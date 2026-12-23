# Runbook de operação: cobra-pix

Procedimento de operação derivado do README, dos workflows em
`.github/workflows/` e de `docs/ROLLBACK.md` e `docs/SLO.md` deste
repositório. Sem endpoint, contato ou etapa inventados: o que não
existe aqui não está neste roteiro.

## Escopo

Cobrança Pix com lembrete automático no WhatsApp para MEI: QR Pix, régua de lembretes, portal do cliente e confirmação manual. Gratuito e auto-hospedado; não há instância pública deste projeto.

## Subida local

- Subida completa: copie o exemplo de ambiente para `.env`, gere o
  hash com `npm run hash-password` e rode `docker compose up --build`;
  o serviço publica só em `127.0.0.1` e falha se faltar variável
  obrigatória. Abra `http://localhost:3000` e entre com `ADMIN_EMAIL`
  e a senha definida.
- Na primeira subida com `WHATSAPP_PROVIDER=baileys`, o QR de
  pareamento aparece no log do servidor: escaneie com o WhatsApp do
  número dedicado. A sessão do WhatsApp vive em volume Docker, nunca
  no repositório.
- Desenvolvimento sem Docker: `npm ci`, `npm run dev` (API na porta
  3000, exige Postgres local) e `npm run dev:web` (front na 5173, com
  proxy para a API). Banco: Postgres 16 via Docker.

## Publicação

- Publicação é auto-hospedada por quem opera: imagem pelo
  `Dockerfile` da raiz e release por tag `v*.*.*`, pelo workflow
  `release.yml`. Não há GitHub Pages neste repositório.
- Configuração é fail-closed: produção exige hash de admin, Pix,
  `DATABASE_URL` e `PUBLIC_PORTAL_URL` HTTPS; valor desconhecido
  aborta a subida, conforme o README.

## Saúde e verificação

- Processo respondendo em `http://localhost:3000`, login do admin
  funcionando e portal do cliente abrindo são a verificação mínima
  após cada subida ou atualização.
- `uptime.yml` roda de hora em hora conferindo o repositório público;
  ele não sonda a instância de nenhum operador.

## Incidente

- Lembrete não enviado ou confirmação errada mexe com dinheiro de terceiros: pare a régua, confira log do servidor e estado no Postgres antes de reenviar qualquer mensagem, e nunca confirme recebimento sem o clique do operador.
- Registre o que foi observado, o commit em produção e o horário
  antes de corrigir; correção entra pelo fluxo normal, com CI verde,
  nunca por edição direta no artefato publicado.
- Vulnerabilidade ou segredo exposto nunca vai para issue pública:
  siga o canal privado de `SECURITY.md` e o roteiro de
  `INCIDENT-RESPONSE.md` quando ele existir na raiz.

## Rollback

- Identifique a última release ou tag boa em GitHub Releases.
- Restaure o artefato dela (no Pages, redeploy do commit da tag; em
  serviço ou binário, a imagem ou o instalador da release), sem tocar
  dado do usuário, conforme `docs/ROLLBACK.md`.
- Verifique depois da restauração: página ou serviço abrindo, console
  limpo e suíte verde no commit restaurado.
- Registre causa e correção no `CHANGELOG.md` antes de nova release.

## Contatos e papéis

- Mantenedor: conta `ManoelVictorD` no GitHub, dona deste repositório.
- Dúvida de uso e bug: templates de issue do repositório, sem dado
  pessoal nem segredo, conforme `SUPPORT.md`.
- Segurança: somente o relato privado descrito em `SECURITY.md`.
- Não há plantão, telefone nem e-mail de suporte publicados neste
  repositório; não prometa prazo de resposta que não esteja em
  `SUPPORT.md` ou `docs/SLO.md`.
