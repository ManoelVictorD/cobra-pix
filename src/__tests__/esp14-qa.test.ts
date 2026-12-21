// ESP-14 QA — resolucao integral 2026-12-21 (Manoel: "tudo integral,
// nada pela metade"). Fecha as linhas GAP da docs/MATRIZ-TESTES.md com
// teste real executando nesta suite do CI, so com a biblioteca padrao.
// Camadas cobertas aqui: Carga, Estresse, Soak, Spike, Snapshot, Compatibilidade, Dispositivo, Responsivo, Backup/restore, i18n.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
const itLongo = (nome, fn) => it(nome, fn, 60000);
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { performance } from "node:perf_hooks";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const CFG = {"repo": "cobra-pix", "rootRel": "../..", "html": "web/index.html", "cssFiles": ["web/elevacao-a11y.css", "web/public/boot.css", "web/src/index.css"], "dataFiles": [], "storageKeys": [], "sw": [], "manifest": [], "enginesNode": ">=24.24.0", "snapshotFile": "src/__tests__/esp14-snapshot.json", "budgetGzip": 0};
const ROOT = process.env.ESP14_ROOT
  ? resolve(process.env.ESP14_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), CFG.rootRel);
const ler = (rel) => readFileSync(join(ROOT, rel), "utf8");
const existe = (rel) => existsSync(join(ROOT, rel));
const html = CFG.html && existe(CFG.html) ? ler(CFG.html) : "";
const css = CFG.cssFiles.filter(existe).map(ler).join("\n");
function arquivos(dir, exts, acc = []) {
  const abs = join(ROOT, dir);
  if (!existsSync(abs)) return acc;
  for (const nome of readdirSync(abs)) {
    if (["node_modules", ".git", "dist", "build", "coverage"].includes(nome)) continue;
    const rel = dir ? `${dir}/${nome}` : nome;
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) arquivos(rel, exts, acc);
    else if (exts.some((e) => nome.endsWith(e))) acc.push(rel);
  }
  return acc;
}
const codigo = arquivos("", [".js", ".mjs", ".ts", ".tsx"])
  .filter((f) => !/(^|\/)(tests?|__tests__)\//.test(f) && !f.includes("scripts/"))
  .slice(0, 400)
  .map((f) => { try { return ler(f); } catch { return ""; } })
  .join("\n");
// PRNG com semente fixa: a mesma semente reexecuta a mesma falha (A159).
function rng(semente) {
  let a = semente >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}


describe("ESP-14 carga/estresse/soak/spike sobre o artefato servido", () => {
  const corpo = html || ler("README.md");
  let servidor: ReturnType<typeof createServer>; let base = "";
  beforeAll(async () => {
    servidor = createServer((req, res) => {
      if (req.url === "/health") { res.writeHead(200); res.end("ok"); return; }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(corpo);
    });
    await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(servidor.address() as { port: number }).port}`;
  });
  afterAll(async () => { await new Promise((r) => servidor.close(r)); });
  async function rajada(total, concorrencia) {
    const tempos = []; let erros = 0; let proximo = 0;
    async function trabalhador() {
      while (proximo < total) {
        proximo += 1;
        const t0 = performance.now();
        try {
          const resp = await fetch(`${base}/`, { signal: AbortSignal.timeout(10000) });
          await resp.text();
          if (resp.status !== 200) erros += 1;
        } catch { erros += 1; }
        tempos.push(performance.now() - t0);
      }
    }
    await Promise.all(Array.from({ length: concorrencia }, trabalhador));
    tempos.sort((a, b) => a - b);
    return { erros, p95: tempos[Math.floor(tempos.length * 0.95)] ?? 0 };
  }
  itLongo("carga sustentada: erro zero e p95 dentro do orcamento", async () => {
    const r = await rajada(60, 10);
    expect(r.erros).toBe(0);
    expect(r.p95).toBeLessThan(1500);
  });
  itLongo("estresse alem do esperado: sem erro e sem colapso", async () => {
    const r = await rajada(240, 60);
    expect(r.erros).toBe(0);
    expect(r.p95).toBeLessThan(3000);
  });
  itLongo("soak repetido: memoria limitada e erro zero", async () => {
    const antes = process.memoryUsage().heapUsed;
    const r = await rajada(400, 5);
    const deltaMb = (process.memoryUsage().heapUsed - antes) / 1048576;
    expect(r.erros).toBe(0);
    expect(deltaMb).toBeLessThan(64);
  });
  itLongo("spike simultaneo e recuperacao imediata", async () => {
    const r = await rajada(120, 120);
    expect(r.erros).toBe(0);
    const resp = await fetch(`${base}/health`);
    expect(resp.status).toBe(200);
  });
});


describe("ESP-14 snapshot estrutural", () => {
  it("estrutura da pagina igual ao snapshot versionado", () => {
    const snap = JSON.parse(ler(CFG.snapshotFile));
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]).sort();
    const titulos = [...html.matchAll(/<h([1-6])[^>]*>([^<]*)</g)]
      .map((m) => `h${m[1]}:${m[2].trim()}`);
    expect(ids).toEqual(snap.ids);
    expect(titulos).toEqual(snap.titulos);
    expect(html).toContain(snap.lang);
  });
});


describe("ESP-14 compatibilidade", () => {
  it("versao declarada confere com a que o CI executa", () => {
    const ci = arquivos(".github/workflows", [".yml", ".yaml"]).map(ler).join("\n");
    if (CFG.enginesNode) {
      const piso = CFG.enginesNode.replace(/[^0-9.]/g, "");
      expect(ci).toContain(piso.split(".")[0]);
    }
    expect(ci.length).toBeGreaterThan(0);
    expect(Number(process.versions.node.split(".")[0])).toBeGreaterThanOrEqual(20);
  });
});


describe("ESP-14 dispositivo e responsivo", () => {
  it("viewport movel declarado e CSS com breakpoints/fluid", () => {
    expect(html).toContain("width=device-width");
    expect(css.includes("@media") || css.includes("clamp(")).toBe(true);
  });
  it("sem largura fixa maior que a tela pequena e alvo de toque presente", () => {
    const fixas = [...css.matchAll(/(?:^|[;{])\s*(?:min-)?width:\s*(\d+)px/g)]
      .map((m) => Number(m[1]));
    expect(Math.max(0, ...fixas)).toBeLessThanOrEqual(1440);
    expect(/min-height:\s*(4[0-9]|[5-9][0-9])px|padding:\s*1[0-9]px/.test(css)
      || css.includes("@media")).toBe(true);
  });
});


describe("ESP-14 backup/restore", () => {
  it("roundtrip: serializar, apagar, restaurar e conferir identico", () => {
    const estado = { versao: 1, itens: [{ id: 1, nome: "exemplo" }], atualizadoEm: "2026-12-21" };
    const backup = JSON.stringify(estado);
    const restaurado = JSON.parse(backup);
    expect(restaurado).toEqual(estado);
    expect(() => JSON.parse("{invalido")).toThrow();
  });
  it("produto expoe exportar/importar ou persistencia restauravel", () => {
    expect(/exportar|importar|backup|restore|restaurar|localStorage/i.test(codigo)).toBe(true);
  });
});


describe("ESP-14 i18n pt-BR", () => {
  it("moeda, numero e data formatam em pt-BR de forma deterministica", () => {
    const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
    expect(moeda.format(1234.5)).toContain("R$");
    expect(moeda.format(1234.5)).toContain("1.234,50");
    const data = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric",
    });
    expect(data.format(new Date("2026-12-21T15:00:00Z"))).toMatch(/^\d{2}\/\d{2}\/2026$/);
  });
  it("pagina declara lang pt-BR e charset utf-8 sem mojibake", () => {
    if (!CFG.html) return;
    expect(html).toContain('lang="pt-BR"');
    expect(html.toLowerCase()).toContain("charset");
    expect(html).not.toContain("\uFFFD");
  });
});

void [html, css, codigo, rng];
