# Modelo de Ameaças — cobra-pix

O cobra-pix lida com **dinheiro e dados pessoais** (nome + WhatsApp de
clientes do MEI). Este documento registra ativos, atacantes e controles.

## Ativos

| Ativo | Sensibilidade |
|---|---|
| Senha de admin (hash Argon2) | Alta — acesso total ao painel |
| Sessões de admin (cookie) | Alta — sequestro = acesso total |
| Dados de clientes (nome + WhatsApp) | Média — dado pessoal (LGPD) |
| Portal tokens (128 bits) | Média — acesso à cobrança sem login |
| Sessão do WhatsApp (Baileys, em disco) | Alta — permite enviar como o número |
| BR Codes / valores de cobrança | Média — exposição indevida |

## Atacantes e vetores

| Atacante | Vetor | Controle |
|---|---|---|
| Visitante curioso | Adivinhar `portal_token` | Token aleatório de 128 bits; token errado → 404, sem vazar existência; sem endpoint de listagem pública |
| Atacante de força bruta | Login do admin | Argon2 + rate limit progressivo (5 tentativas → bloqueio de 15 min; reincidência na última hora → 60 min) + 429 com `Retry-After` + senha forte exigida na prática |
| Atacante de rede | Roubo de sessão | Cookie HttpOnly, SameSite=Lax, Secure em produção; CSRF em todo POST/PUT/DELETE autenticado; expiração de 12 h |
| Atacante de injeção | SQL injection | `pg` com prepared statements em tudo; validação Zod em toda entrada |
| Vazamento de log | Dado pessoal em log | Logs só com metadados (para quem, quando, status) — nunca conteúdo de mensagem, valor ou dado pessoal |
| Roubo do número de WhatsApp | Banimento / uso indevido da sessão Baileys | Número DEDICADO (nunca o pessoal); sessão em volume Docker, fora do repo; volume baixo e humano (só a régua) |
| Funcionário / ex-dono | Acesso residual | Sessões vivem em memória (morrem no restart); trocar `ADMIN_PASSWORD_HASH` invalida logins futuros |

## O que NÃO é ameaça na v1 (por desenho)

- **Cliente mentir "Já paguei":** o dono só confirma depois de ver o dinheiro
  na conta. O risco é aceito e documentado (é o preço de não ter PSP na v1).
- **BR Code falsificado:** o QR é estático e aponta para a chave Pix do MEI;
  não há como "falsificar" um pagamento — só o extrato do dono prova o recebimento.

## Controles fora do código

- Dependabot (npm + GitHub Actions) + Trivy na imagem Docker + Gitleaks
  com varredura de histórico completo no CI.
- Imagem Docker multi-stage, usuário não-root.
- `.env` nunca commitado; `.env.example` com chaves vazias.

## Riscos aceitos (registrados)

1. **Banimento do número no WhatsApp não oficial** — fora do controle do
   código. Mitigações: número dedicado, volume baixo, abstração do provedor
   e caminho de evolução para a Cloud API (ver `docs/whatsapp-evolucao.md`).
2. **Sessão em memória** — um restart do container desloga o admin (aceitável
   na v1; sessões persistidas são evolução futura).
3. **Confirmação manual** — não escala para centenas de cobranças por dia;
   a v2 resolve com PSP (ver Roadmap em `docs/architecture.md`).

## Camadas adicionais (2026-12-06 — além da baseline)

Implementadas nesta data; cada item tem teste automatizado ou evidência em
`src/__tests__/api.test.ts` / `src/__tests__/rateLimit.test.ts`:

- **Rate limiting geral**: `src/rateLimit.ts` — 300 req/min por IP em `/v1/*`,
  60 req/min por IP no portal `/p/*`; 429 com header `Retry-After`. `/health`
  isento (healthcheck do Docker). Limitador em memória (1 instância por
  instalação); em deploy multi-instância, trocar por limitador distribuído.
- **Login com bloqueio progressivo**: `src/auth.ts` — 5 falhas → 15 min;
  reincidência na última hora → 60 min; sucesso limpa o contador; 429 com
  `Retry-After`. CAPTCHA não adotado: sem provedor externo nem segredo de
  terceiros neste projeto auto-hospedado; o bloqueio progressivo + Argon2 é
  o controle vigente.
- **Security headers (Helmet)**: `src/server.ts` — CSP restritiva
  (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`,
  fontes só de `fonts.googleapis.com`/`fonts.gstatic.com`, declaradas no
  `web/index.html`), HSTS, `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy`. Verificado com `curl -I`
  no servidor local (headers presentes; SPA continua servindo).
- **CORS**: nenhum plugin de CORS registrado — o painel é servido pelo
  próprio servidor (same-origin); nenhuma origem cruzada é aceita. Restritivo
  por ausência, por decisão.
- **Validação de entrada**: `:id` validado como UUID em todas as rotas
  (`src/schemas.ts`: `uuidParam`); query de `GET /v1/cobrancas` validada por
  Zod (`status` enum, `clienteId` UUID, `mes` YYYY-MM); token do portal
  validado como 32 hex (formato inválido → 404, sem vazar existência).
- **Timeout e limite de payload**: `bodyLimit` 256 KiB, `connectionTimeout`
  e `requestTimeout` de 30 s no Fastify.
- **Logs sem dado sensível**: o provedor `log` de WhatsApp (só dev) registra
  telefone mascarado (`***-9999`) e só o tamanho da mensagem — nunca o
  conteúdo. A senha efêmera de dev é impressa UMA vez no log na subida sem
  hash (só dev; em produção o boot falha sem `ADMIN_PASSWORD_HASH`).
- **Webhook de pagamento**: NÃO EXISTE na v1 — a confirmação é manual
  (decisão travada); não há assinatura HMAC a verificar. A v2 com PSP deve
  exigir webhook assinado (HMAC) antes de conciliar.
- **Dependabot**: cobre npm (raiz + `web`), GitHub Actions e Docker.
- **CodeQL security-extended**: job `CodeQL (security-extended)` no CI, além
  do Semgrep. **Dependency review**: job no CI (só em PR, falha em HIGH+).
- **Branch protection**: `main` exige PR + status checks do CI (verificado
  via API; pushes via API do mantenedor continuam funcionando).

## Rotação de segredos

Nenhum segredo está hardcoded; todos vivem em variáveis de ambiente
(ver `.env.example`). Para rotacionar:

| Segredo | Como rotacionar |
|---|---|
| `ADMIN_PASSWORD_HASH` | Gere outro hash com `npm run hash-password`, troque no `.env` e reinicie. Sessões em memória morrem no restart. |
| `PIX_KEY` / `PIX_RECEIVER_NAME` / `PIX_CITY` | Troque no `.env` e reinicie. Cobranças já criadas mantêm o BR Code antigo (gerado com a chave anterior) — cancele e recrie as que ainda estão a receber. |
| `WHATSAPP_CLOUD_TOKEN` | Gere outro token na Meta, troque no `.env` e reinicie. |
| Sessão Baileys (`BAILEYS_AUTH_DIR`) | Apague o conteúdo do volume/pasta e pareie de novo (QR no log). |
| `DATABASE_URL` | Troque a senha no Postgres, atualize no `.env` e reinicie. |

Se um segredo vazar: rotacione imediatamente, revogue o antigo no provedor
e registre o incidente (data, escopo, ação) — nunca apenas "troque e esqueça".
