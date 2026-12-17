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
