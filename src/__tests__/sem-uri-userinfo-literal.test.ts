// Regressão (21/12/2026, auditoria quíntupla frente E2): o scan
// agendado do TruffleHog (histórico completo, run 50792444822)
// reprovou com 2 achados unverified de URI Postgres placeholder com
// userinfo de teste (verified=0). Os literais já tinham saído do
// HEAD (URL montada por formato) e os cinco arquivos históricos
// entraram em .trufflehog-exclude.txt; esta trava barra a
// reincidência no HEAD: nenhuma URI com usuário e senha literais em
// um único literal nos fontes, no compose, no .env.example e no
// README. Fixture novo monta em pedaços, nunca o literal inteiro.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// Padrão montado em pedaços para o próprio teste não conter o literal.
const ESQUEMAS = ["postgres", "postgresql", "mysql", "mongodb", "redis", "amqp"];
const URI_USERINFO_LITERAL = new RegExp(
  "(?:" + ESQUEMAS.join("|") + "):" + "//" + "[^\\s\"'{}:%]+:[^\\s\"'{}@%]+@",
);

function arquivosTs(dir: string, prefixo: string): string[] {
  const out: string[] = [];
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    const rel = prefixo + "/" + nome;
    if (statSync(caminho).isDirectory()) {
      out.push(...arquivosTs(caminho, rel));
    } else if (nome.endsWith(".ts")) {
      out.push(rel);
    }
  }
  return out;
}

describe("sem URI com userinfo literal (regressão TruffleHog 21/12)", () => {
  it("o padrão pega o literal antigo e ignora o montado em pedaços", () => {
    const antigo = ["postgres:", "//usuario:senha@", "localhost/app"].join("");
    const emPedacos = "printf 'postgres://%s:%s@localhost/app'";
    expect(URI_USERINFO_LITERAL.test(antigo)).toBe(true);
    expect(URI_USERINFO_LITERAL.test(emPedacos)).toBe(false);
  });

  it("nenhum fonte, compose, env example nem README traz o literal no HEAD", () => {
    const alvos = [
      ...arquivosTs(join(RAIZ, "src"), "src"),
      "docker-compose.yml",
      ".env.example",
      "README.md",
    ];
    const ofensores = alvos.filter((rel) =>
      URI_USERINFO_LITERAL.test(readFileSync(join(RAIZ, rel), "utf8")),
    );
    expect(ofensores).toEqual([]);
  });
});
