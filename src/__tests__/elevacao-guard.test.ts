// Elevação onda 11 (16/12/2026): guarda anti-innerHTML dinâmico,
// anti-monolito de UI em src (>800 linhas) e frescor de dados (A87/A88/A89).
// Pausa de design 10:26: nenhum arquivo de interface alterado nesta onda.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = process.cwd();
const SRC = join(RAIZ, "src");

function arquivos(dir: string): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) out.push(...arquivos(caminho));
    else if (/\.(js|mjs|ts|tsx|jsx|html)$/.test(nome) && !/\.test\./.test(nome)) out.push(caminho);
  }
  return out;
}

describe("elevação — innerHTML seguro e monolito de UI", () => {
  it("nenhum innerHTML/outerHTML/document.write/dangerouslySetInnerHTML em src", () => {
    for (const arquivo of arquivos(SRC)) {
      const codigo = readFileSync(arquivo, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(codigo, arquivo).not.toMatch(/\.(innerHTML|outerHTML)\s*\+?=/);
      expect(codigo, arquivo).not.toMatch(/document\.write\s*\(/);
      expect(codigo, arquivo).not.toContain("dangerouslySetInnerHTML");
    }
  });

  it("nenhum arquivo de código em src acima de 800 linhas", () => {
    for (const arquivo of arquivos(SRC)) {
      const linhas = readFileSync(arquivo, "utf8").split("\n").length;
      expect(linhas, arquivo).toBeLessThanOrEqual(800);
    }
  });
});

describe("elevação — frescor de dados", () => {
  it("sem dataset embarcado: dado é do usuário (banco), frescor N/A por superfície", () => {
    expect(existsSync(join(RAIZ, "data"))).toBe(false);
    expect(existsSync(join(RAIZ, "dados"))).toBe(false);
  });
});


describe("elevação — dinheiro exato (mutante sobrevivente onda 11)", () => {
  it("parseBRLToCents numérico converte reais em centavos exatos", async () => {
    const { parseBRLToCents } = await import("../money.js");
    expect(parseBRLToCents(25.99)).toBe(2599);
    expect(parseBRLToCents(0.01)).toBe(1);
    expect(parseBRLToCents(100)).toBe(10000);
  });
});

describe("auditoria especializada 17/12/2026 — regressões reais", () => {
  it("login tem landmark main (axe landmark-one-main)", () => {
    const login = readFileSync(join(process.cwd(), "web/src/pages/Login.tsx"), "utf8");
    expect(login).toContain("<main");
  });
});
