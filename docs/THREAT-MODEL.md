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
  conteúdo. A senha efêmera de dev é gerada com CSPRNG e gravada em
  `./data/admin-ephemeral-password.txt` (0600) — nunca vai para o log
  (só dev; em produção o boot falha sem `ADMIN_PASSWORD_HASH`).
- **Webhook de pagamento**: NÃO EXISTE na v1 — a confirmação é manual
  (decisão travada); não há assinatura HMAC a verificar. A v2 com PSP deve
  exigir webhook assinado (HMAC) antes de conciliar.
- **Dependabot**: cobre npm (raiz + `web`), GitHub Actions e Docker.
- **CodeQL security-extended**: job `CodeQL (security-extended)` no CI, além
  do Semgrep. **Dependency review**: job no CI (só em PR, falha em HIGH+).
- **Branch protection**: `main` exige status checks do CI (sem exigir PR) (verificado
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

## Cadeia de suprimentos (A17–A19, A25)

- **Actions fixadas por SHA** (A17): todo `uses:` do CI usa SHA de commit, não
  tag móvel — uma tag pode ser reescrita, o SHA não. O Dependabot
  (github-actions) propõe a atualização quando sai versão nova.
- **Scorecard** (A18): workflow `.github/workflows/scorecard.yml` (OSSF,
  semanal às segundas 06:00 UTC + sob demanda), publica o resultado no code
  scanning. Não bloqueia nada — é medição.
- **SARIF + CodeQL estendido** (A19): Semgrep (bloqueante) envia SARIF com
  `upload-sarif@v4`; CodeQL com `queries: security-extended`.
- **SBOM** (A25): o CI gera um SBOM CycloneDX (`sbom.cdx.json`) a cada run e
  o publica como artefato do workflow.
- **Permissões mínimas do CI** (A23): topo `contents: read`; só o job do
  Semgrep tem `security-events: write` (e o job que publica o SBOM tem
  `actions: write`).

## Plano de resposta a incidente (A26)

Se algo der errado (segredo vazado, acesso indevido, dado exposto, serviço
fora do ar por causa de ataque):

1. **Quem**: o mantenedor (Manoel Victor Duarte — victorduarterabelo@gmail.com)
   é o responsável pela resposta; não há equipe de plantão.
2. **Conter**: parar o serviço (`docker compose stop app`), rotacionar `ADMIN_PASSWORD_HASH` e `DATABASE_URL`, e invalidar as sessões (o reinício limpa as sessões em memória). Se o vazamento for de segredo de WhatsApp/Cloud, revogue o token no provedor.
3. **Prazo**: contenção em até 24h após a detecção; correção definitiva na
   próxima release (ou imediatamente, se o risco for crítico).
4. **Comunicar**: avisar os clientes do MEI cujos dados podem ter sido expostos (nome, WhatsApp, e-mail) e, se houver dado de pagamento envolvido, orientar o bloqueio junto ao banco/PSP.
5. **Registrar**: anotar data, escopo, causa raiz e ação tomada neste
   THREAT-MODEL — nunca apenas "trocar e esquecer".

## Monitoramento (A28)

Sem monitoramento externo: o serviço é auto-hospedado em localhost, sem URL
pública para monitorar. O que existe: healthcheck do Docker (`/health`), logs do container e o alerta de saúde do CI.. Alerta externo (UptimeRobot
ou similar) só faz sentido se o serviço ganhar URL pública — decisão futura
do mantenedor.

**Canary token (A49, P2):** tripwire de detecção plantado em 11/12/2026 — URL: https://canarytokens.com/feedback/images/px3kd8e5w98z1nialawxmc1go/submit.aspx, alerta para victorduarterabelo@gmail.com (tipo URL, nunca credencial). Se a URL for acessada, um alerta vai para o e-mail de monitoramento.

## Backup e restauração (B12)

O banco é Postgres 16 em volume Docker (`pgdata`). Backup diário no host:

```bash
docker compose exec -T db pg_dump -U cobra cobra > backup-cobra-$(date +%F).sql
```

Teste de restore mensal: criar um banco `cobra_restore`, importar o dump e
conferir a contagem de clientes/cobranças. O volume também pode ser copiado
com o Postgres parado. Sem o backup, a perda do volume é perda total dos
dados — o backup é responsabilidade do operador (cron no host).

## Resiliência (A22)

- `POST /v1/cobrancas` aceita `Idempotency-Key` (1–128 caracteres
  `[A-Za-z0-9_-]`): replay com a mesma chave devolve a cobrança original
  (201) sem criar outra. Sem a chave, cada POST cria uma cobrança.
  Corrida simultânea com a mesma chave pode duplicar (check-then-store sem
  transação) — o caso real (duplo clique / retry de rede, sequencial) está
  coberto, e o painel trava o botão durante o envio.
- `confirmPayment` é protegido por máquina de estados (só confirma de
  `aguardando_confirmacao`/`a_receber`/`atrasada`; 2ª confirmação → 400).
- Lembretes têm `UNIQUE(cobranca_id, tipo)`: a régua nunca duplica.

## Exceções registradas (§5)

- **MFA de admin ausente (B1) — NÃO conforme, decisão nomeada do Manoel.**
  Exceção registrada não é cumprimento (auditoria 15/12/2026): a revisita
  de 2027-03-06 foi antecipada — decisão do Manoel até **2026-12-21**
  (implementar TOTP com enrollment/códigos de recuperação, ou aceitar o
  risco por escrito com prazo curto). Compensações atuais: Argon2, senha
  mínima de 12, bloqueio progressivo, sessão HttpOnly 12h, CSRF. Até a
  decisão/implementação, este repo não é declarado conforme neste item.

## Correção — baseline v2.3 (2026-12-07)

- **A32 (Node 20 → 22):** CI (`node-version: 22`) e `engines` (`>=22.12`
  em `package.json`, `web/package.json` e nos dois lockfiles);
  `Dockerfile` com `node:22-alpine` fixado por digest no estágio
  web-build e `node:22-bookworm-slim` fixado por digest nos estágios
  server-build e runtime (digests verificados no Docker Hub em
  07/12/2026). Mantido o `bookworm-slim` nos estágios do servidor (o
  runtime usa `apt-get`/`groupadd` do Debian); o `alpine` só no
  web-build, que não usa `apt-get`.
- **A34 (`actions.lock`):** lockfile gerado + job `lockfile` no CI
  (`gh actions-lock --verify`); `zizmor` 1.33.1 no CI (job `zizmor`,
  action `zizmorcore/zizmor-action` v0.9.2 fixada por SHA) e local — 0
  achados após as correções (`persist-credentials: false` em todos os
  checkouts; cooldown de 7 dias no Dependabot).
- **A21 (teste adversário):** suíte em
  `src/__tests__/adversarial.test.ts` (46 vetores) +
  `docs/TESTE-ADVERSARIO.md`, executada localmente. Achados corrigidos
  na mesma passada: valor sem teto, vencimento com data inválida (mês
  13 / dia 32 / 30 de fevereiro), mês 13 no filtro de listagem e
  injeção de fórmula no CSV — ver o documento.
- **A26 (plano de incidente):** `docs/INCIDENT-RESPONSE.md` criado.
- **A25 (SBOM):** já presente — o job `docker` do CI gera SBOM CycloneDX
  com Trivy e publica o artefato `sbom-cobra-pix`; verificado, sem job
  duplicado.
- **PinnedDeps:** imagens Docker fixadas por digest (`Dockerfile`,
  `docker-compose.yml` e o serviço `postgres` do CI — todos com
  `postgres:16-alpine@sha256:9d9e487c…`); todas as Actions fixadas por
  SHA (A17); `pipx install semgrep==1.188.0` sem hash — o Scorecard
  conta como não fixado (mesma situação do preco-certo: melhoria
  futura, ver o relatório).
- **Dependabot:** ignorado o major do `eslint` (≥ 10) em
  `.github/dependabot.yml` — o `@typescript-eslint` 8.x não suporta o
  ESLint 10 (o PR #24 do Dependabot quebrava o Lint); revisitar quando
  sair o `@typescript-eslint` compatível.
- **Testes:** 68 → 114 (46 vetores adversários novos; os 6 testes do
  `store.postgres.test.ts` seguem pulados sem Postgres — rodam no CI).

## Correção — baseline v2.7 (2026-12-10, auditoria dupla)

- **A32 (Node 22 → 24.24.0):** `Dockerfile` com `node:24.24.0-alpine` fixado por digest no estágio web-build (`sha256:0b019592…`) e `node:24.24.0-bookworm-slim` fixado por digest nos estágios server-build e runtime (`sha256:115c0283…`, ambos verificados na API do Docker Hub em 10/12/2026); CI (`node-version: 24.24.0`), `engines` (`>=24.24.0` em `package.json`, `web/package.json` e nos dois lockfiles). A base Node 22 estava abaixo do mínimo novo 22.24.0 (digests pinados eram de imagem anterior ao release de segurança de 09/dez/2026, 17 CVEs).
## Correções — auditoria 12/12, passadas 3/4 (frente 1, subconjunto B)

- **Gap 6.1 (importante):** poda oportunista + teto de entradas nos três
  mapas em memória (rate limit por IP, tentativas de login, sessões) —
  muitos IPs/e-mails distintos não fazem a memória crescer sem limite.
- **Gap 6.2 (importante):** criação de cobrança atômica (cobrança +
  lembretes + evento + chave de idempotência com hash do corpo numa
  transação; mesma chave com corpo diferente = 409; corrida com a mesma
  chave desfaz a duplicata) e confirmação com transição condicional
  atômica (confirmação dupla não cria recorrência duplicada). Migração
  003 adiciona `body_hash` em `idempotency_keys`.
- **Gap 6.3 (importante):** portal `paid` responde a visão enxuta (sem
  `portalToken`/`clienteId`/`paidConfirmedBy`) e só aceita a transição a
  partir de `a_receber`/`atrasada` — repetição é 409, sem sobrescrever o
  comprovante nem gerar evento novo.
- **Gap 6.4 (melhoria):** login verifica Argon2 sempre (hash descartável
  quando o e-mail não é o do admin — sem enumeração por timing);
  e-mail/senha com teto de tamanho no schema.
- **Gap 6.5 (melhoria):** `parseBRLToCents` com regex estrita pt-BR
  (`""`/`R$`/`1e3`/`0x10` rejeitados); chave Pix validada em bytes e erro
  de configuração Pix vira 400 orientado (não 500); `normalizePhone`
  distingue DDD 55 local de DDI 55; Cloud API com timeout e
  `phoneNumberId` só dígitos; senha efêmera gravada com criação exclusiva
  (sem seguir symlink).
- **Listas paginadas:** clientes/cobranças com `limit`/`offset` validados
  (teto 1.000 por página; CSV limitado a 10.000 linhas).

## Registro 15/12/2026 — dependências

Varredura baseline v2.22: `axios` e `image-size` **não existem** neste repo (manifesto e lockfiles conferidos em 15/12/2026, busca sem resultado) — mínimo novo de axios não se aplica aqui; nada foi adicionado. Indicadores A70 novos: nenhum (sem `.claude/.gemini/.cursor/.vscode`, hook ou token amplo).
