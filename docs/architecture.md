# Arquitetura — cobra-pix

> Método em 4 passos (contexto → containers → componentes → decisões),
> adaptado do system-design-primer.

## 1. Contexto

**Problema:** o MEI cobra o cliente inadimplente à mão, no WhatsApp, e perde
tempo e dinheiro perseguindo pagamento.

**Usuários:**
- **Dono (MEI):** cadastra clientes e cobranças, acompanha o painel e confirma
  recebimentos com 1 clique.
- **Cliente do MEI:** recebe o lembrete no WhatsApp, abre o portal, paga o QR
  Pix no app do banco e toca "Já paguei".

**Sistemas externos:** WhatsApp (Baileys na v1, Cloud API na evolução) e o
app do banco do cliente (leitura do QR Pix). Não há PSP nem banco na v1:
o BR Code é estático e gerado localmente.

## 2. Containers

```
Dono (navegador) ── Painel React ──┐
Cliente (navegador) ── Portal ─────┼── Fastify (TypeScript, :3000)
                                   │    ├─ Rotas (auth, clientes, cobranças, portal)
                                   │    ├─ Serviços (cobrança, régua, pagamento)
WhatsApp (Baileys) ◄── Provedor ──┤    ├─ Job da régua (node-cron, 08:00 BRT)
                                   │    └─ Postgres 16 (clientes, cobranças, lembretes, eventos)
node-cron ── dispara a régua ──────┘
```

- **app** (Node 20 + Fastify v5): API + front-end estático (o build do React
  é servido pelo próprio Fastify).
- **db** (Postgres 16): dados relacionais com transações; SQLite ficaria
  curto aqui (recorrência + régua + multi-tenant futuro).
- **web** (React 19 + Vite + Tailwind v4): painel do dono + portal do cliente
  (rotas separadas, mesmo build).

## 3. Componentes (servidor)

| Componente | Responsabilidade |
|---|---|
| `src/brcode.ts` | Builder BR Code (TLV + CRC16-CCITT), próprio, sem PSP |
| `src/money.ts` | Centavos inteiros, formatação BRL |
| `src/store.ts` | Interface `Store` + `MemoryStore` (testes) |
| `src/db.ts` | `PostgresStore` + migrações (prepared statements) |
| `src/services/billing.ts` | Recorrência (próximo vencimento) + agenda da régua |
| `src/services/reminders.ts` | Texto das mensagens da régua (pt-BR) |
| `src/services/payments.ts` | Confirmação manual + criação da próxima recorrente |
| `src/services/whatsapp/` | `WhatsAppProvider` + Baileys / Cloud API / log |
| `src/jobs/reminderJob.ts` | Sweep da régua: devidos → envia → marca enviado |
| `src/routes` (em `server.ts`) | Auth, clientes, cobranças, portal público |
| `src/auth.ts` | Argon2, sessão por cookie, CSRF, rate limit de login |
| `migrations/001_init.sql` | Esquema inicial (tenants, clientes, cobranças, lembretes, eventos) |

**Fluxo de dados:** cobrança criada → BR Code gerado → régua agendada
(4 lembretes persistidos) → cron 08:00 dispara → mensagem via provedor →
cliente abre o portal → paga → "Já paguei" → dono confirma → `recebida` +
evento registrado (+ próxima cobrança se recorrente).

**A régua sem duplicar e sem perder disparo:** lembretes persistidos com
status; na subida, o job reprocessa os atrasados; idempotência por
`(cobranca_id, tipo)` (constraint UNIQUE + `ON CONFLICT DO NOTHING`);
o envio só acontece se a cobrança ainda estiver a receber/atrasada no
momento do envio.

## 4. Decisões (ADRs)

| # | Decisão | Por quê |
|---|---|---|
| 1 | Confirmação **manual** na v1 | Sem PSP, sem custo, sem conta externa. A automática exige PSP (v2). Decisão travada do dono. |
| 2 | BR Code estático, sem txid dinâmico | Não há PSP para gerar txid dinâmico; o txid é a referência fixa da cobrança. |
| 3 | Postgres (não SQLite) | Recorrência + régua + multi-tenant futuro pedem relacional com transações. |
| 4 | Provedor WhatsApp por interface | Troca Baileys ↔ Cloud API por env, sem tocar no resto do código. |
| 5 | Baileys pinado em 7.2.0 | 7.2.0 é stable; o 6.7.24 trazia `libsignal` por URL git crua (proibido pela baseline A36 v2.6) e o 7.2.0 usa `libsignal` ^7.0.1 do npm; `@adiwajshing/baileys` está abandonado. |
| 6 | Senha única de admin (Argon2) | Multi-tenant mínimo: 1 dono por instalação; sem multiusuário na v1. |
| 7 | Dinheiro em centavos inteiros | Nunca float para R$ — todo cálculo e teste usa centavos. |
| 8 | Eventos append-only | Auditoria do ciclo de vida da cobrança sem UPDATE/DELETE. |

## Próximos passos / Roadmap (v2 e além)

A v1 é a versão recomendada; abaixo estão as expansões já definidas,
registradas como intenção — sem promessa de prazo.

- **Confirmação automática via PSP:** receber o webhook do PSP (ex.: Asaas,
  Mercado Pago) e marcar a cobrança como `recebida` sozinha. Exige conta do
  dono no PSP, chaves guardadas com segurança e endpoint de webhook assinado.
- **API oficial do WhatsApp (Cloud API):** trocar `WHATSAPP_PROVIDER=cloud`
  — o esqueleto já existe em `src/services/whatsapp/provider.ts`.
  Ver `docs/whatsapp-evolucao.md`.
- **Boleto e cartão** como meios adicionais de cobrança.
- **NF-e** para as cobranças.
- **Multiusuário com papéis** (a tabela `tenants` já existe para o
  multi-tenant futuro).
- **App mobile nativo** (hoje o painel é responsivo).
