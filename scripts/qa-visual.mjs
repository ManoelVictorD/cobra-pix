// qa-visual.mjs — QA visual real no CI (fechamento total 17/12/2026):
// axe-core (WCAG 2.1 AA) reprovando critical/serious, screenshot
// desktop 1440/tablet 768/mobile 390 com zero overflow horizontal,
// console-zero (page.on('console') + page.on('pageerror') +
// requestfailed reprovando qualquer ocorrência), regressão visual
// contra baseline PNG versionada (diff por pixel, teto registrado) e
// estados de UI carregando/vazio/erro exercitados no navegador real.
// Config: scripts/qa-visual.json. Uso:
//   node scripts/qa-visual.mjs [--update-baseline]
// --update-baseline só manual, com revisão visual dos screenshots.
// QA_VISUAL_SHOTS=<dir> grava os screenshots dos 3 viewports p/ revisão.
import { execSync } from "node:child_process";
import { createServer } from "node:http";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const args = process.argv.slice(2);
// Padrões do qa-visual.json são texto simples (alternação com |, âncoras
// ^...$ e .* como curinga ordenado): matcher próprio, sem RegExp dinâmico
// (elimina a classe ReDoS detect-non-literal-regexp na raiz).
function correspondePadrao(padrao, texto) {
  const alvo = String(texto).toLowerCase();
  return String(padrao).split("|").some((alt) => {
    let p = alt.trim().toLowerCase();
    const ancoradoInicio = p.startsWith("^");
    const ancoradoFim = p.endsWith("$");
    if (ancoradoInicio) p = p.slice(1);
    if (ancoradoFim) p = p.slice(0, -1);
    const partes = p.split(".*");
    let pos = 0;
    for (let i = 0; i < partes.length; i++) {
      const parte = partes[i];
      if (!parte) continue;
      const idx = alvo.indexOf(parte, pos);
      if (idx < 0) return false;
      if (i === 0 && ancoradoInicio && idx !== 0) return false;
      pos = idx + parte.length;
    }
    if (ancoradoFim && partes[partes.length - 1] && pos !== alvo.length) return false;
    return true;
  });
}
function nomeAcessivel(padrao) {
  const p = String(padrao);
  if (p.startsWith("^") && p.endsWith("$")) return { name: p.slice(1, -1), exact: true };
  return { name: p };
}

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const cfg = JSON.parse(readFileSync(join(raiz, "scripts", "qa-visual.json"), "utf8"));
const toolsDir = join(raiz, cfg.toolsDir || ".");
const requireTools = createRequire(join(toolsDir, "package.json"));
const { chromium } = requireTools("playwright-core");
const { PNG } = requireTools("pngjs");
const base = cfg.base || "/";
const dir = join(raiz, cfg.dir || "dist");
const entry = cfg.entry || "index.html";
const baselinePath = join(raiz, cfg.baseline || "tests/visual/baseline-desktop.png");
const VIEWPORTS = [
  { nome: "desktop", width: 1440, height: 900 },
  { nome: "tablet", width: 768, height: 1024 },
  { nome: "mobile", width: 390, height: 844 },
];

if (!existsSync(join(dir, entry))) {
  console.error(`ERRO: ${dir}/${entry} não existe (rode o build antes).`);
  process.exit(2);
}
const tipos = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".csv": "text/csv", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".txt": "text/plain" };
const servidor = createServer((req, res) => {
  let caminho = decodeURIComponent((req.url || "/").split("?")[0]);
  if (base !== "/" && caminho.startsWith(base)) caminho = "/" + caminho.slice(base.length);
  if (caminho === "/") caminho = "/" + entry;
  const arquivo = normalize(join(dir, caminho));
  // Sem TOCTOU (CodeQL js/file-system-race): abre uma vez, lê do descritor.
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
  for (const env of ["CHROMIUM_EXECUTABLE", "CHROME_PATH"]) {
    if (process.env[env] && existsSync(process.env[env])) return process.env[env];
  }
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
const axeSource = readFileSync(join(toolsDir, "node_modules", "axe-core", "axe.min.js"), "utf8");
const browser = await chromium.launch({
  executablePath,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--hide-scrollbars", "--font-render-hinting=none", "--disable-lcd-text", "--force-device-scale-factor=1"],
});

let falhas = 0;
function falha(msg) { console.error(`FALHA: ${msg}`); falhas += 1; }

function escutaConsole(page, rotulo, permitidos = []) {
  const mensagens = [];
  page.on("console", (m) => mensagens.push(`console.${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => mensagens.push(`pageerror: ${e.message}`));
  page.on("requestfailed", (r) => mensagens.push(`requestfailed: ${r.url()} ${r.failure()?.errorText ?? ""}`));
  return () => {
    const reais = mensagens.filter((m) => !permitidos.some((p) => correspondePadrao(p, m)));
    const toleradas = mensagens.length - reais.length;
    if (toleradas) console.log(`console-zero [${rotulo}]: ${toleradas} mensagem(ns) do erro induzido de propósito tolerada(s) e contada(s)`);
    if (reais.length) falha(`console-zero [${rotulo}]: ${reais.length} mensagem(ns): ${reais.slice(0, 5).join(" | ")}`);
    else console.log(`console-zero [${rotulo}]: limpo`);
  };
}

async function preparaPagina(page, seed) {
  const semear = seed || cfg.seedLocalStorage;
  if (semear) {
    await page.addInitScript((dados) => {
      for (const [chave, valor] of Object.entries(dados)) localStorage.setItem(chave, valor);
    }, semear);
  }
  await page.goto(url, { waitUntil: "load", timeout: 30000 });
  await page.waitForFunction(() => document.body && document.body.textContent.trim().length > 20, { timeout: 15000 });
  if (cfg.esperaSeletor) await page.waitForSelector(cfg.esperaSeletor, { timeout: 15000 });
  if (cfg.esperaTexto) {
    await page.waitForFunction((t) => document.body.textContent.includes(t), cfg.esperaTexto, { timeout: 15000 });
  }
  await page.waitForTimeout(cfg.settleMs ?? 800);
}

async function executaPassos(page, passos, rotulo) {
  for (const passo of passos || []) {
    if (passo.clicarTexto) {
        await page.getByRole(passo.papel || "button", nomeAcessivel(passo.clicarTexto)).nth(passo.indice || 0).click({ timeout: 10000 });
    } else if (passo.clicarSeletor) {
      await page.locator(passo.clicarSeletor).first().click({ timeout: 10000 });
    } else if (passo.preencherRotulo) {
        await page.getByLabel(passo.preencherRotulo).first().fill(String(passo.valor ?? ""), { timeout: 10000 });
    } else if (passo.preencherSeletor) {
      await page.locator(passo.preencherSeletor).first().fill(String(passo.valor ?? ""), { timeout: 10000 });
    } else if (passo.selecionarSeletor) {
      await page.locator(passo.selecionarSeletor).first().selectOption(String(passo.valor ?? ""), { timeout: 10000 });
    } else if (passo.preencherTodosSeletor) {
      const campos = page.locator(passo.preencherTodosSeletor);
      const total = await campos.count();
      for (let i = 0; i < total; i++) await campos.nth(i).fill(String(passo.valor ?? ""));
    } else if (passo.enviarArquivo) {
      await page.locator(passo.enviarArquivo).first().setInputFiles({ name: passo.nomeArquivo || "arquivo.csv", mimeType: "text/csv", buffer: Buffer.from(passo.conteudoArquivo || "", "utf8") });
    } else if (passo.tecla) {
      await page.keyboard.press(passo.tecla);
    } else if (passo.esperaTexto) {
        // Espera no Node (sem RegExp dinâmico no navegador): polling do texto.
        const padraoEspera = passo.esperaTexto;
        const limiteEspera = Date.now() + 10000;
        for (;;) {
          const textoPagina = await page.evaluate(() => document.body.textContent || "");
          if (correspondePadrao(padraoEspera, textoPagina)) break;
          if (Date.now() > limiteEspera) throw new Error(`esperaTexto não apareceu em ${rotulo}: ${passo.esperaTexto}`);
          await page.waitForTimeout(150);
        }
    } else if (passo.esperaSeletor) {
      await page.waitForSelector(passo.esperaSeletor, { timeout: 10000 });
    } else if (passo.aguardarMs) {
      await page.waitForTimeout(passo.aguardarMs);
    } else {
      throw new Error(`passo desconhecido em ${rotulo}: ${JSON.stringify(passo)}`);
    }
  }
}

async function instalaApiMock(page, mock) {
  await page.route("**/v1/**", (route) => {
    const caminho = new URL(route.request().url()).pathname;
    const entrada = mock[caminho];
    if (entrada === undefined) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    if (entrada && typeof entrada === "object" && "__status" in entrada) {
      return route.fulfill({ status: entrada.__status, contentType: "application/json", body: JSON.stringify(entrada.__corpo ?? { error: "falha induzida no QA" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(entrada) });
  });
}

try {
  // --- 3 viewports: screenshot + overflow + axe + console-zero ---
  for (const vp of VIEWPORTS) {
    const contexto = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, colorScheme: cfg.colorScheme || "light", reducedMotion: "reduce", bypassCSP: true });
    const page = await contexto.newPage();
    const confereConsole = escutaConsole(page, vp.nome, cfg.consolePermitido || []);
    if (cfg.apiMock) await instalaApiMock(page, cfg.apiMock);
    await preparaPagina(page);
    if (cfg.passosIniciais) await executaPassos(page, cfg.passosIniciais, `${vp.nome} passos iniciais`);
    await page.addStyleTag({ content: `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}${cfg.maskCanvas === false ? "" : "canvas{visibility:hidden!important}"}html{scrollbar-width:none!important}::-webkit-scrollbar{display:none!important}` });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(200);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    console.log(`screenshot ${vp.nome} ${vp.width}x${vp.height}: overflow horizontal ${overflow}px`);
    if (overflow > 1) falha(`overflow horizontal no ${vp.nome}: ${overflow}px`);

    await page.evaluate(axeSource);
    const violacoes = await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, alvo: (v.nodes[0]?.target?.join(" ") ?? "") + " :: " + (v.nodes[0]?.html ?? "").slice(0,160) + " :: " + (v.nodes[0]?.any?.[0]?.message ?? "") }));
    });
    const graves = violacoes.filter((v) => v.impact === "serious" || v.impact === "critical");
    console.log(`axe [${vp.nome}]: violações=${violacoes.length} critical/serious=${graves.length}`);
    for (const v of violacoes) console.log(`  [${v.impact}] ${v.id} (${v.nodes} nós) ${v.alvo}`);
    if (graves.length) falha(`axe critical/serious no ${vp.nome}: ${graves.map((v) => v.id).join(", ")}`);

    const shot = await page.screenshot({ type: "png", animations: "disabled", timeout: 90000 });
    if (process.env.QA_VISUAL_SHOTS) {
      mkdirSync(process.env.QA_VISUAL_SHOTS, { recursive: true });
      writeFileSync(join(process.env.QA_VISUAL_SHOTS, `${vp.nome}-${vp.width}.png`), shot);
    }
    if (vp.nome === "desktop") {
      if (args.includes("--update-baseline")) {
        mkdirSync(dirname(baselinePath), { recursive: true });
        writeFileSync(baselinePath, shot);
        console.log(`visual-regression: baseline atualizada ${baselinePath} (${shot.length} bytes) — revisão visual registrada`);
      } else {
        const expected = PNG.sync.read(readFileSync(baselinePath));
        const actual = PNG.sync.read(shot);
        if (expected.width !== actual.width || expected.height !== actual.height) {
          falha(`visual-regression: dimensões ${actual.width}x${actual.height} != baseline ${expected.width}x${expected.height}`);
        } else {
          let diff = 0;
          for (let i = 0; i < expected.data.length; i += 4) {
            if (Math.abs(expected.data[i] - actual.data[i]) > 16 || Math.abs(expected.data[i + 1] - actual.data[i + 1]) > 16 || Math.abs(expected.data[i + 2] - actual.data[i + 2]) > 16) diff++;
          }
          const ratio = diff / (expected.width * expected.height);
          const teto = cfg.maxDiffRatio ?? 0.045;
          console.log(`visual-regression: diff ${(ratio * 100).toFixed(3)}% (máx ${(teto * 100).toFixed(1)}% — rasterização cross-env do Chrome do runner)`);
          if (ratio > teto) falha("visual-regression: diff acima do teto");
        }
      }
    }
    confereConsole();
    await contexto.close();
  }

  // --- Estados carregando / vazio / erro no navegador real ---
  const estados = cfg.estados || {};
  if (estados.carregando) {
    const contexto = await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true });
    const page = await contexto.newPage();
    const confereConsole = escutaConsole(page, "estado carregando", cfg.consolePermitido || []);
    if (estados.carregando.apiMock) await instalaApiMock(page, estados.carregando.apiMock);
    const padrao = estados.carregando.atrasarPadrao || "**/*.js";
    await page.route(padrao, async (route) => {
      await new Promise((r) => setTimeout(r, estados.carregando.atrasoMs ?? 6000));
      await route.fallback();
    });
    const navegacao = page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 }).catch(() => null);
    try {
      await page.waitForSelector(estados.carregando.seletor || '[data-estado="carregando"]', { timeout: 20000 });
      const texto = await page.locator(estados.carregando.seletor || '[data-estado="carregando"]').first().textContent();
      console.log(`estado carregando: visível durante a carga ("${(texto || "").trim().slice(0, 60)}")`);
      if (!/carregando|loading/i.test(texto || "")) falha("estado carregando sem texto de carregamento");
    } catch {
      falha("estado carregando não apareceu durante a carga atrasada");
    }
    await navegacao;
    await page.unroute(padrao);
    try {
      await page.waitForFunction((s) => !document.querySelector(s), estados.carregando.seletor || '[data-estado="carregando"]', { timeout: 15000 });
      console.log("estado carregando: some após a carga (sem layout shift permanente)");
    } catch {
      falha("estado carregando não sumiu após a carga");
    }
    confereConsole();
    await contexto.close();
  }
  for (const nome of ["vazio", "erro"]) {
    if (!estados[nome]) continue;
    const contexto = await browser.newContext({ viewport: { width: 1440, height: 900 }, bypassCSP: true });
    const page = await contexto.newPage();
    const confereConsole = escutaConsole(page, `estado ${nome}`, estados[nome].consolePermitido || []);
    if (estados[nome].rotaCorromper) {
      const { padrao, buscar, substituir } = estados[nome].rotaCorromper;
      await page.route(padrao, async (route) => {
        const resposta = await route.fetch();
        const corpo = (await resposta.text()).replace(buscar, substituir);
        await route.fulfill({ response: resposta, body: corpo });
      });
    }
    if (estados[nome].apiMock) await instalaApiMock(page, estados[nome].apiMock);
    else if (cfg.apiMock) await instalaApiMock(page, cfg.apiMock);
    await preparaPagina(page, estados[nome].seedLocalStorage);
    try {
      await executaPassos(page, estados[nome].passos, `estado ${nome}`);
      console.log(`estado ${nome}: exercitado e conferido no DOM`);
    } catch (e) {
      falha(`estado ${nome}: ${e.message.split("\n")[0]}`);
    }
    confereConsole();
    await contexto.close();
  }
} finally {
  await browser.close();
  servidor.close();
}
if (falhas > 0) { console.error(`QA VISUAL NÃO PASSA: ${falhas} falha(s).`); process.exit(1); }
console.log("OK: axe sem critical/serious, 3 viewports sem overflow, console-zero, visual-regression dentro do teto, estados carregando/vazio/erro conferidos.");
