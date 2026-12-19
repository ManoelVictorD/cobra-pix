# cobra-pix

> **Cobrança Pix com lembrete automático no WhatsApp para MEI — QR Pix, régua de lembretes, portal do cliente, confirmação manual. Gratuito e auto-hospedado.**

O MEI cobra o cliente inadimplente à mão, no WhatsApp, e perde tempo e dinheiro perseguindo pagamento. O cobra-pix resolve isso: você cadastra o cliente e a cobrança, o sistema gera o QR Pix, lembra o cliente no WhatsApp nos 4 momentos certos e o cliente paga pelo portal — você só confirma o recebimento com 1 clique.

## Captura de tela

![Captura de tela da interface do projeto](tests/visual/baseline-desktop.png)

## O que a v1 faz

- **Clientes + cobranças recorrentes** — mensal, semanal ou avulsa, com QR Pix (BR Code estático gerado localmente, **sem PSP e sem mensalidade**).
- **Régua de lembretes no WhatsApp** — 3 dias antes → no vencimento → 3 e 7 dias de atraso. A mensagem leva o valor, o vencimento e o link do portal.
- **Portal do cliente** — link público por cobrança: valor, vencimento, QR Code, botão "Copiar código Pix" e "Já paguei" (com comprovante opcional).
- **Confirmação manual de pagamento** — o cliente toca "Já paguei" e você confirma com 1 clique depois de ver o dinheiro na conta. **Não há conciliação automática na v1** (exige PSP — ver [Roadmap](#próximos-passos--roadmap-v2)).
- **Painel do dono** — a receber / atrasado / recebido, por cliente e por mês; exportar CSV.
- **Provedor WhatsApp trocável por env** — Baileys na v1, Cloud API oficial como evolução (ver `docs/whatsapp-evolucao.md`).

## ⚠️ Aviso importante — WhatsApp não oficial

A v1 usa a API **não oficial** do WhatsApp (Baileys), porque ela não exige conta Meta nem número verificado. Isso traz **risco de banimento do número**. Para se proteger:

- **Use um número DEDICADO** para as cobranças — **nunca o seu número pessoal**.
- O sistema só envia os lembretes da régua (volume baixo, com intervalo entre mensagens, nada de disparo em massa).
- A sessão do WhatsApp vive em volume Docker, nunca no repositório.
- O caminho de migração para a **API oficial da Meta (Cloud API)** está documentado em `docs/whatsapp-evolucao.md` — trocar é só mudar `WHATSAPP_PROVIDER=cloud`.

## Rode em 5 minutos

```bash
# 1. Copie o ambiente e preencha TUDO (Pix, senha do banco, URL HTTPS)
cp .env.example .env

# 2. Gere o hash da senha de admin e cole em ADMIN_PASSWORD_HASH no .env
npm run hash-password

# 3. Suba tudo (app + Postgres). O compose é de produção e fail-closed:
#    publica só em 127.0.0.1 e falha se faltar variável obrigatória.
docker compose up --build

# 4. Abra http://localhost:3000 (loopback) e entre com ADMIN_EMAIL + a senha.
#    Para o cliente acessar o portal, exponha via seu proxy HTTPS e aponte
#    PUBLIC_PORTAL_URL para esse domínio https.
```

Na primeira subida com `WHATSAPP_PROVIDER=baileys`, o QR de pareamento aparece no log do servidor — escaneie com o WhatsApp do **número dedicado**. Para testar sem WhatsApp fora do Docker, use `NODE_ENV=development` + `WHATSAPP_PROVIDER=log` (a mensagem vai para o log, sem enviar nada; em produção o `log` é recusado).

### Desenvolvimento (sem Docker)

```bash
npm ci
npm run hash-password   # cole o hash no .env
npm run dev             # API em :3000 (precisa de Postgres local)
npm run dev:web         # front em :5173, com proxy para a API
```

## Como funciona o fluxo

1. Você cria o cliente (nome + WhatsApp) e a cobrança (descrição, valor, vencimento, frequência).
2. O sistema gera o BR Code e agenda os 4 lembretes (persistidos — se o container reiniciar, nada se perde e nada duplica).
3. Todo dia às 08:00 (BRT) o job dispara os lembretes devidos no WhatsApp.
4. O cliente abre o portal, paga o QR no app do banco e toca **"Já paguei"**.
5. Você confere o dinheiro na conta e toca **"Confirmar recebimento"** — a cobrança vira `recebida` e, se for recorrente, a próxima já é criada.

## Stack

| Peça | Escolha |
|---|---|
| Back-end | Node 20 + TypeScript + Fastify v5 + Zod v4 |
| Banco | Postgres 16 (Docker) |
| Front-end | React 19 + TypeScript + Vite + Tailwind v4 |
| Agendamento | node-cron (régua diária 08:00 BRT) |
| WhatsApp | `@whiskeysockets/baileys` **7.2.0 pinado** |
| QR | `qrcode` + builder BR Code próprio (TLV + CRC16-CCITT) |
| Testes | Vitest + injeção do Fastify (sem subir porta) |
| CI | GitHub Actions (lint + testes + build da imagem + Trivy + Gitleaks) |

## API (resumo)

| Método | Rota | Descrição |
|---|---|---|
| `POST /v1/auth/login` | `{email, password}` → sessão (cookie HttpOnly) + CSRF | Login do admin |
| `POST /v1/clientes` / `GET /v1/clientes` | CRUD de clientes | — |
| `POST /v1/cobrancas` / `GET /v1/cobrancas?status=` | CRUD + lista (gera BR Code na criação) | — |
| `POST /v1/cobrancas/:id/confirm` | Dono confirma recebimento | → `recebida` (+ próxima recorrente) |
| `GET /v1/dashboard` | Totais por status/mês | Painel |
| `GET /v1/cobrancas.csv` | Exportar CSV (teto de 10.000 com aviso de truncamento) | — |
| `POST /v1/cobrancas/:id/portal-token` | Rotaciona o link do portal (mata o anterior) | — |
| `DELETE /v1/cobrancas/:id/portal-token` | Revoga o link do portal | — |
| `GET /p/:portal_token` | Portal público do cliente | Ver QR + "Já paguei" |
| `POST /p/:portal_token/paid` | Cliente confirma pagamento | → `aguardando_confirmacao` |
| `GET /health` | Saúde | — |

## Segurança

- Senha de admin com hash **Argon2**; sessão por cookie HttpOnly, SameSite=Lax, Secure em produção; **CSRF** em todo POST/PUT/DELETE autenticado; **rate limit** no login (5 tentativas → bloqueio 5 min).
- Portal público só por token aleatório de 128 bits guardado **só como hash SHA-256**, com expiração (vencimento + 30 dias) e revogação/rotação; token errado/expirado/revogado → 404, sem vazar existência; sem listagem pública. Cada lembrete rotaciona o link (o anterior morre) e o painel gera link novo sob demanda — vazamento do banco não entrega link vivo.
- Configuração **fail-closed**: sem `NODE_ENV` o padrão é produção; valor desconhecido aborta; produção exige hash de admin, Pix, `DATABASE_URL` e `PUBLIC_PORTAL_URL` HTTPS. O compose publica só em loopback e nenhuma credencial vive no repositório.
- Régua idempotente: claim atômico com lease antes do envio, teto de tentativas com backoff e status `pulado` próprio.
- Dinheiro em **centavos inteiros**; `pg` com prepared statements; validação Zod em toda entrada.
- Sem log de mensagem de WhatsApp com valor ou dado pessoal — só metadados.
- Docker multi-stage, usuário não-root; Trivy + Gitleaks no CI.
- Modelo de ameaças completo em `docs/THREAT-MODEL.md`.

## LGPD — responsabilidade do MEI

O sistema guarda dados de **clientes do MEI** (nome + WhatsApp) para enviar os lembretes. O **MEI é o controlador** desses dados: cabe a ele ter base legal para usá-los (ex.: execução do contrato de prestação de serviço) e atender pedidos dos titulares. O sistema:

- guarda só o necessário (nome, WhatsApp, e-mail opcional);
- **excluir um cliente apaga as cobranças associadas** (cascata);
- não vende, não compartilha e não envia esses dados para nenhum terceiro (o único envio é o lembrete, para o próprio cliente, pelo WhatsApp).

## Próximos passos / Roadmap (v2)

A v1 é a versão recomendada; as expansões abaixo já estão definidas e documentadas (sem promessa de prazo):

- **Confirmação automática via PSP** — o PSP avisa quando o Pix cai e o app marca como pago sozinho (conta no PSP, chaves, webhook assinado).
- **API oficial do WhatsApp (Cloud API)** — o esqueleto já existe; ver `docs/whatsapp-evolucao.md`.
- Boleto e cartão, NF-e, multiusuário com papéis, app mobile nativo.

Detalhes em `docs/architecture.md`.

## Testes

```bash
npm test          # unidade + API (MemoryStore) + integração Postgres (pula sem TEST_DATABASE_URL)
TEST_DATABASE_URL montada por printf (ver CI) — sem literal URI-com-userinfo : SENHA @ HOST:5432/BANCO_DE_TESTE  # placeholder: troque pelos valores do seu Postgres de teste npm test   # com integração
```

## Licença

MIT — ver `LICENSE`.

## Canário de detecção (A49)

Este repositório tem um canário de detecção (tripwire) plantado: https://canarytokens.com/feedback/qgwd4b4nyqo5botx6do49fw4d/post.jsp

Se essa URL for acessada, um alerta é disparado para o mantenedor — é o alarme de que alguém está sondando o repositório. Não acesse a URL do canário.


Matriz de camadas de testes (baseline A65): [docs/MATRIZ-TESTES.md](docs/MATRIZ-TESTES.md).

## Como usar

```bash
npm ci --ignore-scripts
npm start
npm run dev
```

Testes: rode a suíte do repositório antes de qualquer mudança (comando no `package.json`/CI). Contribuição: veja `CONTRIBUTING.md`.
