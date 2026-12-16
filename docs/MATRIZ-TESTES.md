# Matriz de camadas de testes — cobra-pix (baseline A65, regra 36)

Auditoria quíntupla 14/12/2026. Todas as camadas da matriz canônica
(`matriz-camadas-testes.md`) consideradas: evidência automatizada, ou N/A
justificado por superfície inexistente (nunca por improbabilidade), ou GAP
nomeado com dono e prazo. Camada com GAP não é conformidade declarada.

| Camada | Estado | Evidência / motivo do N/A / GAP |
|---|---|---|
| Unidade | evidência | suíte em src/__tests__/adversarial.test.ts (+9 arquivos) rodando no CI |
| Componente | evidência | testes de componente/módulo na suíte do CI |
| Integração | evidência | testes de integração/fluxo na suíte do CI |
| Contrato/API | evidência | schema/validação de entrada testados na suíte |
| Sistema | evidência | fluxo completo exercitado pela suíte |
| E2E/UI | GAP | aplicável sem evidência automatizada — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte (regra 23) |
| Acessibilidade | GAP | GAP nomeado 15/12/2026: declaração anterior sem artefato/teste localizável — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte; GAP não é conformidade |
| Visual/regressão | GAP | aplicável sem evidência automatizada — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte (regra 23) |
| Performance | GAP | GAP nomeado 15/12/2026: declaração anterior sem artefato/teste localizável — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte; GAP não é conformidade |
| Carga | GAP | GAP nomeado 15/12/2026: declaração anterior sem artefato/teste localizável — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte; GAP não é conformidade |
| Estresse | GAP | GAP nomeado 15/12/2026: declaração anterior sem artefato/teste localizável — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte; GAP não é conformidade |
| Soak | GAP | GAP nomeado 15/12/2026: declaração anterior sem artefato/teste localizável — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte; GAP não é conformidade |
| Spike | GAP | GAP nomeado 15/12/2026: declaração anterior sem artefato/teste localizável — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte; GAP não é conformidade |
| Segurança SAST | evidência | CodeQL/Semgrep bloqueante no CI (A3/A19) |
| Segurança DAST | N/A | sem site publicado |
| Segurança IAST | N/A | sem runtime instrumentável em produção (sem servidor hospedado próprio) |
| SCA | evidência | SCA + Dependabot + SBOM no CI (A2/A25) |
| Secret scan | evidência | Gitleaks + TruffleHog bloqueantes (A1/A42/A51) |
| Fuzz | evidência | fuzz de parsers/entradas no CI (A46) |
| Pentest | GAP | aplicável sem evidência automatizada — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte (regra 23) |
| Mutação | GAP | aplicável sem evidência automatizada — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte (regra 23) |
| Property-based | evidência | property-based na suíte |
| Snapshot | GAP | aplicável sem evidência automatizada — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte (regra 23) |
| Compatibilidade | GAP | GAP nomeado 15/12/2026: declaração anterior sem artefato/teste localizável — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte; GAP não é conformidade |
| Dispositivo | GAP | aplicável sem evidência automatizada — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte (regra 23) |
| Responsivo | GAP | aplicável sem evidência automatizada — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte (regra 23) |
| Offline/PWA | N/A | sem PWA nem site publicado |
| Migração/dados | evidência | migrations versionadas |
| Backup/restore | GAP | GAP nomeado 15/12/2026: declaração anterior sem artefato/teste localizável — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte; GAP não é conformidade |
| Caos/resiliência | evidência | timeout/retry/fail-closed testados (A10/A22) |
| Observabilidade | evidência | uptime/health/log sem PII (A11/A28) |
| Aceitação/UAT | evidência | critérios e demo no README; revisão do Manoel pós-publicação |
| Regressão | evidência | suíte completa a cada push/PR no CI |
| Smoke/sanidade | evidência | uptime/smoke pós-deploy (A28) |
| Exploratório | evidência | sessão exploratória da auditoria quíntupla 14/12/2026 (frentes 1–5, cético A54) |
| i18n | GAP | aplicável sem evidência automatizada — dono Pôti, prazo 2026-12-21, re-verificação na auditoria seguinte (regra 23) |
| Usabilidade | evidência | interface demo testável (regra 20) |
| Conformidade LGPD | evidência | THREAT-MODEL + minimização (B7/catálogo linha 29) |
| Firmware/HIL | N/A | sem firmware/hardware |

GAPs abertos nesta data (revisado 15/12/2026): E2E/UI, Acessibilidade, Visual/regressão, Performance, Carga, Estresse, Soak, Spike, Pentest, Mutação, Snapshot, Compatibilidade, Dispositivo, Responsivo, Backup/restore, i18n.

## Elevação onda 11 — piso v2.28, só não-visuais (16/12/2026, pausa de design 10:26)

Ferramenta real, nunca menção (A81/F70); threshold/budget = ratchet medido
(nunca abaixo do já alcançado); meta de subida: coverage linhas/funções ≥ 90,
branches ≥ 85; mutação ampliar a lista de mutantes dirigidos; budget apertar
a margem a cada passada. Axe/visual-regression/monolito de interface
**aguardam a pausa de design** (nenhuma mudança visual nesta onda).

- **Coverage com threshold bloqueante (A82)**: linhas 73.55 / funções 70.58 / branches 63.98 / statements 70.45 → threshold 73/70/63/70. Comando no CI de
  push: `npm run test:coverage` (Vitest v8) ou `coverage run -m pytest` +
  `coverage report` (Python, `fail_under` no `pyproject.toml`).
- **Mutação dirigida com break 100% (A83)**: 3 mutantes nomeados nos módulos
  críticos mortos pela suíte alvo; workflow agendado semanal + manual
  `.github/workflows/mutacao.yml` (actions por SHA + `actions.lock`),
  comando `npm run test:mutation` / `python3 scripts/mutation_check.py`.
  Score dirigido medido na elevação: 3/3 mortos (100%, break 100; 1 mutante vivo inicial virou teste exato de parseBRLToCents).
- **Performance budget (A86)**: 307941 bytes / load 2708ms medidos → budget 355156 bytes / 5708ms. Ferramenta
  `scripts/performance-budget.mjs` (Chrome headless sobre a UI servida
  localmente) + `scripts/performance-budget.json`; job
  `performance-budget` no CI reprova estouro de bytes ou de load.
- **Frescor de dados (A87)**: N/A por superfície inexistente (sem dataset embarcado; dado é do usuário no banco), premissa travada no guarda.
- **innerHTML seguro + monolito em src (A88/A89)**: guarda executável na
  suíte (`elevacao-guard`) reprova `innerHTML`/`outerHTML`/`document.write`/
  `dangerouslySetInnerHTML` e arquivo de código em `src` acima de 800 linhas.
  Nenhuma ocorrência dinâmica existia; a guarda trava a regressão.
- **Snapshot local (A90)**: elevação feita a partir do tarball/API do HEAD
  remoto da hora (parent do push = HEAD confirmado); snapshot velho nunca
  editado.

