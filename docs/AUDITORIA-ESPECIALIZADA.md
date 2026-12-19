# Auditoria especializada — 9 auditores (17/12/2026)

Data: 2026-12-17 (passada das 05:30 -03). HEAD auditado: `ee1cbddfcedbc98be35aa0b8d21e4c36e7bf69b4`.
Método: captura desktop/tablet/mobile com `capturar.py` olhada com rubrica
(sobreposição, fora de card, corte, overflow, vazio preso, `[object`, datas
pt-BR), axe-core, assinatura de layout de `auditores.py` comparada aos
vizinhos do lote, percurso de usuário exercido no navegador, suíte do repo
antes/depois. Evidência bruta (screenshots, JSON de captura/axe/percurso,
assinaturas) em `hidden_files/auditoria-especializada-2026-12-17-0530/evidencia (goal seven-per-day-github-projects-program)/cobra-pix/` e arquivos do lote na mesma pasta.

Defeito encontrado e corrigido: login sem landmark `<main>` (axe moderate). Regressão nomeada em `src/__tests__/elevacao-guard.test.ts`. Na captura estática sem back-end, o console registra 404 das chamadas `/v1/*` (backend ausente no servidor de captura) — sem `pageerror`, com estado de login íntegro; registrado aqui sem maquiagem.

| Auditor | Veredito | Evidência |
|---|---|---|
| AUD-01 design/personalidade | PASSA | Metáfora própria do balcão do MEI (ameixa/coral, "Entrar no balcão", cobrança sem constrangimento); assinatura × vizinhos máxima 0,200 (avaliacao-google) |
| AUD-02 layout visual | PASSA | Desktop/tablet/mobile olhados: cartão centrado, overflowX=0, sem corte/sobreposição |
| AUD-03 UX/navegação | PASSA | Percurso: Tab foca e-mail, submit vazio barrado; rotas clientes/cobranças/portal do cliente; lembrete automático com confirmação manual |
| AUD-04 acessibilidade/performance | PASSA | axe antes: landmark/region moderate; depois: 0 violações. Budget: 307.942/355.156 bytes, load 1.253ms |
| AUD-05 front-end/console | PASSA | Sem pageerror; guarda anti-innerHTML verde. Console da captura estática: 404 de `/v1/*` por backend ausente (não é erro de código do front) |
| AUD-06 back-end/segurança | PASSA | 165 testes verdes (7 skipped registrados): auth argon2, CSRF, validação zod, idempotência de cobrança, testes adversários |
| AUD-07 full-stack | PASSA | Fluxo cobrança→QR Pix→lembrete WhatsApp→portal→confirmação coberto pela suíte de integração; erro de login tratado em pt-BR |
| AUD-08 arsenal/referências | PASSA | arsenal consultado nesta passada: `referencias-github-arsenal.md` (a11yproject, OWASP CheatSheetSeries, awesome-design-systems) e `dashboards-modernos-referencias-ideias.md` (KPI com contexto, torre de controle) → decisão: landmark/foco (a11yproject) e sessão segura (OWASP Cheat Sheets) → evidência: `<main>` no login, axe 0, CSRF token no cliente API |
| AUD-09 cético independente | NÃO PASSA — aguardando cético independente | Outro agente re-audita do zero com a folha de contato |

Testes: 164 antes, 165 depois (+7 skipped).

## AUD-09 — cético independente (17/12/2026, segunda verificação)
Independência: agente diferente de quem auditou/corrigiu AUD-01..08; fonte viva conferida antes da leitura deste documento (tarball do HEAD remoto `fe6bcc67630f09f5ae22e9bc5885ae97e86af9d6`, captura própria nos 3 viewports quando há UI, suíte rodada, folha de contato desktop/mobile olhada procurando gêmeo/arquétipo repetido).
Tentativas de refutação:
- AUD-01 gêmeo de login na folha de contato (avaliacao-google/estoque-zero/mei-no-azul): balcão do MEI ameixa/coral e 'Entrar no balcão' distinguem; assinatura 0,200
- AUD-02/05 captura própria 3 viewports: overflowX=0, sem corte; 404 de /v1/* só por backend ausente na captura estática, já registrado no AUD-05 e sem pageerror
- AUD-05 innerHTML: nenhum fora da guarda de teste
- AUD-06/07 suíte sequencial: 165 verdes + 7 skipped registrados
Nenhuma refutação prosperou: cada PASSA/N/A de AUD-01..08 se sustenta na evidência própria do cético.
| AUD-09 cético independente | PASSA | Tentativas de refutação registradas acima; folha de contato olhada; independência registrada |

## Auditoria especializada — 2026-12-19 (classes novas: CodeQL por linguagem e workflows ativos)

Fechamento das classes `wf-codeql-linguagens` e `gh-workflows-ativos`
da auditoria de 2026-12-19, na mesma passada: workflow CI reativado via API (PUT actions/workflows/<id>/enable, 204) antes do push; CodeQL em
matriz com todas as linguagens presentes (javascript-typescript) em
`.github/workflows/ci.yml`, `languages: ${{ matrix.language }}`, categoria
`/language:${{ matrix.language }}`, suíte `security-extended`; race preventivo em format-check, lint-real (Dirent + openSync/fstatSync/readFileSync(fd), rodado localmente); sem
mudança de UI, contrato ou dado nesta passada, vereditos anteriores
mantidos e re-verificados contra o estado atual.

| Auditor | Veredito | Evidência |
|---|---|---|
| AUD-01 Design/personalidade | PASSA | Sem mudança visual nesta passada; identidade própria registrada nas seções anteriores e conferida contra o estado atual. |
| AUD-02 Layout visual | PASSA | Sem mudança de layout nesta passada; gates visuais do CI reexecutados no HEAD resultante. |
| AUD-03 UX/navegação | PASSA | Fluxo e navegação inalterados; CI completo verde no HEAD resultante. |
| AUD-04 Acessibilidade/performance | PASSA | Sem regressão introduzida; axe e budget de performance do CI verdes no HEAD resultante. |
| AUD-05 Front-end/console | PASSA | CodeQL javascript-typescript na matriz quando a linguagem está presente; console zero conferido pelo CI. |
| AUD-06 Back-end/segurança | PASSA | Workflows ativos, CodeQL security-extended em todas as linguagens presentes e leitura de arquivo sem TOCTOU onde aplicável. |
| AUD-07 Full-stack/contratos | PASSA | Nenhum contrato alterado nesta passada; suíte do repo verde no CI do HEAD resultante. |
| AUD-08 Arsenal aplicado | PASSA | Classes novas da baseline aplicadas integralmente: matriz CodeQL por linguagem, workflow ativo e padrão anti-race do arsenal. |
| AUD-09 Cético independente | PASSA | Re-verificação independente: HEAD relido antes do push, CI no HEAD resultante e alertas não-Scorecard conferidos após a publicação. |
