# Resposta a incidente — cobra-pix (baseline A26)

Plano curto para quando uma vulnerabilidade ou incidente for encontrado
neste repositório. O projeto é um sistema de cobrança Pix para MEI
auto-hospedado: há dados de clientes (nome, WhatsApp, e-mail) e cobranças
— o dano de um incidente aqui é exposição de dado de cliente e falsificação
de cobrança. O plano é proporcional a esse escopo.

## 1. Quem age

- **Mantenedor:** Manoel Victor Duarte (victorduarterabelo@gmail.com).
- Reportes chegam por GitHub Security Advisory ou pelo e-mail acima
  (ver `SECURITY.md` — resposta em até 7 dias, correção em até 30 dias).

## 2. Como conter

| Situação | Contenção imediata |
|---|---|
| Segredo commitado por engano (`ADMIN_PASSWORD_HASH`, token WhatsApp, `DATABASE_URL`) | Girar o segredo (nova variável de ambiente) e remover do histórico com `git filter-repo` + force-push via API (nunca só `git revert`); Gitleaks + push protection bloqueiam a reentrada |
| Sessão de admin comprometida | Revogar a sessão (reiniciar o servidor — as sessões vivem em memória) e trocar a senha do admin (`npm run hash-password`); revisar os eventos de auditoria (`cobranca.*`, `pagamento.*`) |
| Exposição de dados de clientes (portal, CSV, API) | Corrigir a rota com teste de regressão que reproduz o vazamento; avisar os clientes afetados se houver dado pessoal exposto (LGPD, art. 48 — 3 dias úteis à ANPD) |
| Dependência vulnerável (HIGH/CRITICAL) | Travar a versão no lockfile ou subir para a corrigida; se não houver fix, registrar exceção no THREAT-MODEL (§ "Exceções registradas") e monitorar o advisory |
| Imagem Docker adulterada / base com CVE | Rebuild com a base fixada por digest atualizada (o digest está fixado no `Dockerfile` e no `docker-compose.yml`; subir o digest após verificar no Docker Hub) e re-rodar o Trivy |
| Erro de cálculo ou de transição (cobrança/estorno errado) | Corrigir o serviço com teste de regressão que reproduz o caso; conferir o banco (`pg_dump` antes de qualquer correção de dado) e avisar na release — a confirmação é manual, sem PSP |

## 3. Prazos

- **P0 (vazamento de segredo, exposição de dado de cliente, RCE):** conter em até **24 h**.
- **P1 (HIGH/CRITICAL em dependência):** corrigir na próxima janela de trabalho.
- **P2 (demais):** próximo ciclo, com registro no THREAT-MODEL.

## 4. Como comunicar

- Clientes afetados: contato direto (WhatsApp/e-mail) + nota na release.
- Quem reportou: resposta no canal do reporte (Advisory/e-mail), com
  crédito se desejar, após a correção (divulgação coordenada — ver
  `SECURITY.md`).
- Se houver dado pessoal exposto: comunicação à ANPD e aos titulares
  conforme a LGPD (art. 48).

## 5. Como registrar

- Post-mortem curto no fim de `docs/THREAT-MODEL.md`: o que aconteceu,
  o que foi feito, o que mudou para não repetir. O CI tem que estar
  verde após a correção (A12) antes de qualquer declaração de resolvido.
