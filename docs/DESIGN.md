# Design — cobra-pix

## Matriz de cobertura e cadeia de estudo (A107–A109, 17/12/2026)

| Superfície | Contemplado | Inserido agora |
|---|---|---|
| Código limpo | lint/format/type no CI, sem TODO órfão, sem monolito >800 | conferência A107 na mesma passada |
| Design/QA | identidade própria (balcão de loja amigável: creme quente, ameixa, coral, lilás), estados vazio/erro | carregando real, screenshot 1440/768/390 olhado, axe critical/serious = 0, console-zero, regressão visual com baseline no CI |
| Testes antecipatórios | suíte funcional/adversarial existente | metamórfico/diferencial (round-trip BR Code, CRC adulterado, BRL), golden (000201) e combinatorial (valores × txids) em `src/__tests__/antecipatorios.test.ts` |

Cadeia referência → decisão → evidência:
- Referência: arsenal §3/§6 (a11yproject — contraste AA/foco visível;
  shadcn/ui + Radix/Base UI — componentes próprios acessíveis;
  awesome-design-systems; @chase.h.ai — fugir do visual genérico de IA)
  e conhecimento-engenharia (métodos por superfície).
- Decisão: preservar funcionalidade e identidade do domínio, refinar
  só o reprovado pela prova visual/axe, sem camada cosmética parametrizada.
- Evidência: `scripts/qa-visual.mjs` no CI (job qa-visual), baseline
  `tests/visual/baseline-desktop.png`, screenshots dos 3 viewports
  olhados e suíte antecipatória verde.


## Arsenal 17/12 — referência → decisão → evidência

Varredura 345→374 (`aplicacao-arsenal-2026-12-17.md`): só referência
pertinente ao tipo entra; watchlist sem licença não é referência.

| Referência | Decisão neste projeto | Evidência |
|---|---|---|
| mocasus/unprompted (arquétipo nomeado + anti-slop) | arquétipo do domínio nomeado antes do acabamento; screenshot 3 viewports olhado reprova genérico | prova: QA visual/axe/console no CI + screenshots olhados (grupo7.md) |
| style-dictionary + terrazzo (token fonte única/DTCG) | tokens CSS custom properties como fonte única da identidade; nenhum hex solto de outra paleta | prova: QA visual/axe/console no CI + screenshots olhados (grupo7.md) |
| beautiful-web-type + brand-identity-skill | tipografia display própria do domínio com prova visual desktop/mobile | prova: QA visual/axe/console no CI + screenshots olhados (grupo7.md) |
| authelia/authelia | login próprio com sessão; MFA/SSO registrado como decisão futura, sem fingir SSO | prova: QA visual/axe/console no CI + screenshots olhados (grupo7.md) |
| pyeventsourcing/eventsourcing | cobrança como estado auditável com transições nomeadas | prova: QA visual/axe/console no CI + screenshots olhados (grupo7.md) |
| tradingview/lightweight-charts | série mensal do painel; canvas só se a série crescer — hoje KPI + tabela bastam | prova: QA visual/axe/console no CI + screenshots olhados (grupo7.md) |
