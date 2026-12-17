// performance-budget.mjs — elevação onda 11 (16/12/2026, piso A86):
// performance budget sobre a UI real servida localmente: bytes
// transferidos + tempo de load no Chrome headless (playwright-core).
// Pausa de design 10:26: só medição/budget, nenhuma mudança visual;
// axe/visual-regression aguardam a liberação (nomeados na matriz).
// Budget: scripts/performance-budget.json (medido na elevação + margem
// registrada; estouro reprova o CI — ratchet A81, régua só sobe).
import { execSync } from "node:child_process";
import { createServer } from "node:http";
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const cfg = JSON.parse(readFileSync(join(raiz, "scripts", "performance-budget.json"), "utf8"));
const requireTools = createRequire(join(raiz, cfg.toolsDir || ".", "package.json"));
const { chromium } = requireTools("playwright-core");
const base = cfg.base || "/";
const dir = join(raiz, cfg.dir || "dist");
const entry = cfg.entry || "index.html";
if (!existsSync(join(dir, entry))) {
  console.error(`ERRO: ${dir}/${entry} não existe (rode o build antes).`);
  process.exit(2);
}
const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".csv": "text/csv", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm" };
const servidor = createServer((req, res) => {
  let caminho = decodeURIComponent((req.url || "/").split("?")[0]);
  if (base !== "/" && caminho.startsWith(base)) caminho = "/" + caminho.slice(base.length);
  if (caminho === "/") caminho = "/" + entry;
  const arquivo = normalize(join(dir, caminho));
  // Sem TOCTOU (CodeQL js/file-system-race): abre uma vez e le do
  // descritor; nada de existsSync/statSync antes do readFileSync.
  let dados = null;
  if (arquivo.startsWith(dir)) {
    let fd;
    try {
      fd = openSync(arquivo, "r");
      if (fstatSync(fd).isFile()) dados = readFileSync(fd);
    } catch { dados = null; } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  if (dados === null) {
    if (extname(caminho) && extname(caminho) !== ".html") { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "text/html" });
    res.end(readFileSync(join(dir, entry)));
    return;
  }
  res.writeHead(200, { "content-type": tipos[extname(arquivo)] ?? "application/octet-stream" });
  res.end(dados);
});
await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${servidor.address().port}${base}`;

function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const cache = join(homedir(), ".cache", "ms-playwright");
  try {
    for (const entryName of readdirSync(cache).sort().reverse()) {
      for (const rel of ["chrome-headless-shell-linux64/chrome-headless-shell", "chrome-linux/chrome", "chrome-linux64/chrome"]) {
        const p = join(cache, entryName, rel);
        if (existsSync(p)) return p;
      }
    }
  } catch { /* cache ausente */ }
  for (const name of ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"]) {
    try {
      const found = execSync(`command -v ${name}`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      if (found) return found;
    } catch { /* próximo */ }
  }
  return null;
}
const executablePath = findChrome();
if (!executablePath) { console.error("ERRO: nenhum Chrome/Chromium encontrado."); servidor.close(); process.exit(2); }
const browser = await chromium.launch({
  executablePath,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
});
let falhas = 0;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", bypassCSP: true });
  let bytes = 0;
  const corpos = [];
  page.on("response", (response) => {
    corpos.push(response.body().then((b) => { bytes += b.length; }).catch(() => { /* corpo indisponível */ }));
  });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: "load", timeout: 30000 });
  await page.waitForFunction(() => document.body && document.body.textContent.trim().length > 20, { timeout: 15000 });
  await page.waitForTimeout(cfg.settleMs ?? 800);
  await Promise.all(corpos);
  const loadMs = Date.now() - t0;
  console.log(`performance budget: ${bytes} bytes (budget ${cfg.budgetBytes}), load ${loadMs}ms (budget ${cfg.budgetMs}ms) — ${cfg.nota || ""}`);
  if (bytes > cfg.budgetBytes) { console.error("PERF BUDGET bytes estourado"); falhas += 1; }
  if (loadMs > cfg.budgetMs) { console.error("PERF BUDGET load estourado"); falhas += 1; }
  await page.close();
} finally { await browser.close(); servidor.close(); }
if (falhas > 0) { console.error(`PERFORMANCE BUDGET NÃO PASSA: ${falhas} falha(s).`); process.exit(1); }
console.log("OK: performance budget respeitado (bytes e load dentro do teto ratchet).");
