# Teste adversário — cobra-pix (A21)

> Executado em 2026-12-07, antes do push da correção da baseline v2.3,
> como suíte automatizada em `src/__tests__/adversarial.test.ts` (46
> vetores). Nenhum vetor burlou uma defesa sem correção — os 46 passam.
> Quatro achados reais foram corrigidos na mesma passada (regra 23),
> antes do push — ver "Falhas encontradas".

## Superfície

API Fastify de cobrança Pix para MEI: admin com sessão por cookie
HttpOnly + CSRF, clientes, cobranças com BR Code, portal público por
token de 128 bits, exportação CSV, lembretes por WhatsApp (Baileys/log).
Sem PSP — a confirmação de pagamento é manual (B31 N/A).

## Vetores tentados e resultado

| # | Vetor | Alvo | Resultado |
|---|---|---|---|
| 1–2 | Sem cookie; cookie inválido | auth | ✅ BLOQUEADO — 401 |
| 3 | Senha errada; e-mail errado; e-mail inválido; senha vazia | login | ✅ BLOQUEADO — 401 / 400 |
| 4 | E-mail em maiúsculas com a senha certa | login | ✅ CORRETO — aceito (comparação case-insensitive) |
| 5 | Flags do cookie de sessão | sessão | ✅ CORRETO — HttpOnly + SameSite=Lax + Path=/ |
| 6 | Logout e reuso do cookie | sessão | ✅ BLOQUEADO — 401 após o logout |
| 7 | 5 falhas de login + 6ª tentativa (mesmo com a senha certa) | rate limit de login | ✅ BLOQUEADO — 429 com `Retry-After` |
| 8–9 | POST sem CSRF; com CSRF errado | CSRF | ✅ BLOQUEADO — 403 |
| 10 | CSRF de outra sessão | CSRF | ✅ BLOQUEADO — 403 (sessões isoladas) |
| 11 | GET autenticado sem CSRF | CSRF | ✅ CORRETO — GET não exige CSRF |
| 12–16 | Cliente: nome vazio, nome com 121 caracteres, WhatsApp inválido/curto, e-mail inválido | `POST /v1/clientes` | ✅ BLOQUEADO — 400 |
| 17 | Nome com `<script>alert(1)</script>` | `POST /v1/clientes` | ✅ BLOQUEADO (como execução) — volta como dado em JSON |
| 18–19 | id não-UUID; UUID inexistente (GET/PUT/DELETE) | rotas de clientes | ✅ BLOQUEADO — 400 / 404 |
| 20 | SQL injection no id (`' OR '1'='1`) | rotas | ✅ BLOQUEADO — 400 (validação UUID antes do banco) |
| 21–24 | Cobrança: valor zero/negativo/float | `POST /v1/cobrancas` | ✅ BLOQUEADO — 400 |
| 25 | Cobrança com valor acima do teto (R$ 1 trilhão) | `POST /v1/cobrancas` | ⚠️ ENCONTRADO E CORRIGIDO — não havia teto; agora o máximo é R$ 999.999.999,99 |
| 26–27 | Descrição vazia / com 201 caracteres | `POST /v1/cobrancas` | ✅ BLOQUEADO — 400 |
| 28 | Vencimento fora do formato | `POST /v1/cobrancas` | ✅ BLOQUEADO — 400 |
| 29–31 | Vencimento mês 13, dia 32, 30 de fevereiro | `POST /v1/cobrancas` | ⚠️ ENCONTRADO E CORRIGIDO — o `Date` do JS rolava a data em silêncio e a régua era agendada para a data errada; agora a data é validada como data de calendário real |
| 32 | Frequência inválida; clienteId não-UUID | `POST /v1/cobrancas` | ✅ BLOQUEADO — 400 |
| 33 | Cobrança para cliente inexistente | `POST /v1/cobrancas` | ✅ BLOQUEADO — 404 |
| 34 | Cobrança válida | `POST /v1/cobrancas` | ✅ CORRETO — 201 com BR Code e portalToken de 32 hex |
| 35 | Mesma `Idempotency-Key` duas vezes | idempotência | ✅ CORRETO — mesma cobrança, sem duplicar |
| 36 | `Idempotency-Key` com espaço / 129 caracteres / vazia | idempotência | ✅ BLOQUEADO — 400 |
| 37 | Confirmar cancelada; cancelar recebida; confirmar duas vezes | ciclo de vida | ✅ BLOQUEADO — 400 |
| 38 | Cancel/confirm de cobrança inexistente | ciclo de vida | ✅ BLOQUEADO — 404 |
| 39 | Token de portal inválido / aleatório | portal | ✅ BLOQUEADO — 404 idêntico (sem vazar existência) |
| 40 | Portal expõe campos internos? | portal | ✅ BLOQUEADO — só os campos públicos (sem `portalToken`, `clienteId`, `id`) |
| 41 | "Já paguei" em cobrança cancelada; comprovante com 501 caracteres | portal | ✅ BLOQUEADO — 400 |
| 42 | QR do portal de cobrança inexistente | portal | ✅ BLOQUEADO — 404 |
| 43 | Nome `=2+2` e descrição `@SUM(A1:A10)` no CSV | exportação CSV | ⚠️ ENCONTRADO E CORRIGIDO — o Excel avaliava como fórmula mesmo entre aspas; agora os campos são neutralizados com apóstrofo |
| 44–45 | `formatBRL` negativo/float; `parseBRLToCents` texto/negativo/infinito | dinheiro (unidade) | ✅ BLOQUEADO — lança erro |
| 46 | Payload acima de 256 KB; JSON malformado | robustez | ✅ BLOQUEADO — 413 / 400 |
| 47 | Listagem com status inválido, clienteId não-UUID, mês 13 ou `mes=dezembro` | `GET /v1/cobrancas` | ⚠️ ENCONTRADO E CORRIGIDO (em parte) — o mês 13 passava pelo regex; agora o mês é validado (01–12). Os demais já davam 400 |

## Falhas encontradas durante o teste (todas corrigidas antes do push)

1. **Valor sem teto (vetor 25)** — `cobrancaSchema.amountCents` não
   tinha máximo: uma cobrança de R$ 1 trilhão era criada. Corrigido:
   teto de R$ 999.999.999,99 (`src/schemas.ts`).
2. **Data de vencimento inválida aceita (vetores 29–31)** — o regex só
   checava o formato: "2026-13-45" passava e o `Date` do JS rolava
   para 2027-02-14 em silêncio, agendando a régua de lembretes para a
   data errada. Corrigido: validação de data de calendário real
   (`src/schemas.ts`).
3. **Mês 13 na listagem (vetor 47)** — o mesmo problema no filtro
   `mes`: "2026-13" passava. Corrigido: mês validado entre 01 e 12
   (`src/schemas.ts`).
4. **Injeção de fórmula no CSV (vetor 43)** — o `escape()` do CSV só
   dobrava as aspas: um nome começando com `=` era avaliado como
   fórmula ao abrir no Excel. Corrigido: campos que começam com `=`,
   `+`, `-`, `@`, tab ou CR ganham apóstrofo (`src/server.ts`).

## Risco residual conhecido

- **Corrida simultânea com a mesma `Idempotency-Key` pode duplicar:**
  o check-then-store não é transacional (documentado no THREAT-MODEL,
  seção "Resiliência"). O caso real (duplo clique / retry de rede,
  sequencial) está coberto.
- **Sem MFA do admin:** exceção registrada (§5 do THREAT-MODEL, prazo
  de revisita 2027-03-06). O controle atual é Argon2 + bloqueio
  progressivo de login + sessão HttpOnly com expiração.
- **WhatsApp Baileys:** a sessão vive em volume Docker, nunca no
  repositório; a v1 não recebe webhook de PSP (confirmação manual).

## Como reproduzir

```bash
npm test   # inclui src/__tests__/adversarial.test.ts (46 vetores)
```
