/**
 * cobra-pix — servidor Fastify.
 *
 * Rotas:
 *  GET  /health
 *  POST /v1/auth/login | POST /v1/auth/logout | GET /v1/me
 *  CRUD /v1/clientes (+ DELETE em cascata)
 *  POST /v1/cobrancas | GET /v1/cobrancas | GET /v1/cobrancas/:id
 *  POST /v1/cobrancas/:id/cancel | POST /v1/cobrancas/:id/confirm
 *  GET  /v1/dashboard | GET /v1/cobrancas.csv
 *  GET  /p/:token | GET /p/:token/qr | POST /p/:token/paid   (portal público)
 *
 * Segurança: sessão por cookie HttpOnly + CSRF em todo POST/PUT/DELETE
 * autenticado; rate limit no login (bloqueio progressivo) e na API/portal
 * (429 + Retry-After); CSP restritiva via Helmet; CORS ausente por decisão
 * (same-origin — o painel é servido pelo próprio servidor, sem origem
 * cruzada); portal só por token aleatório de 128 bits
 * (token errado -> 404, sem vazar existência); sem log de dado pessoal.
 * Não há webhook de pagamento recebido na v1 (confirmação manual) — não há
 * assinatura HMAC a verificar; a v2 com PSP deve exigir webhook assinado.
 */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import fastifyHelmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { z } from 'zod';
import { buildBrCode } from './brcode.js';
import type { AppConfig } from './config.js';
import { DUMMY_PASSWORD_HASH, LoginRateLimiter, SESSION_COOKIE, SessionStore, verifyAdminPassword } from './auth.js';
import { reminderSchedule, chargeTxid } from './services/billing.js';
import { confirmPayment } from './services/payments.js';
import { cobrancaSchema, clienteSchema, listCobrancasQuerySchema, loginSchema, paginationQuerySchema, paidClaimSchema, portalTokenParam, uuidParam } from './schemas.js';
import { RateLimiter } from './rateLimit.js';
import type { Cobranca, Store } from './store.js';
import { newPortalToken } from './store.js';
import type { WhatsAppProvider } from './services/whatsapp/provider.js';

export interface AppOptions {
  config: AppConfig;
  store: Store;
  whatsapp: WhatsAppProvider;
  /** Em testes, permite injetar a hora ("agora") — padrão: hora real. */
  now?: () => Date;
}

type AuthedRequest = FastifyRequest & { sessionEmail?: string };

function parseBody<S extends z.ZodType>(schema: S, body: unknown): { ok: true; data: z.infer<S> } | { ok: false; error: string } {
  const result = schema.safeParse(body);
  if (!result.success) {
    const first = result.error.issues[0];
    return { ok: false, error: first ? `${first.path.join('.')}: ${first.message}` : 'Dados inválidos' };
  }
  return { ok: true, data: result.data };
}

function badRequest(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: message });
}

/** Valida um parâmetro :id como UUID; responde 400 e retorna null se inválido. */
function parseUuidParam(reply: FastifyReply, value: string): string | null {
  const result = uuidParam.safeParse(value);
  if (!result.success) {
    badRequest(reply, 'Identificador inválido');
    return null;
  }
  return result.data;
}

/**
 * Chave de idempotência (A22): `Idempotency-Key` opcional em POST /v1/cobrancas.
 * Formato: 1–128 caracteres [A-Za-z0-9_-]. Chave repetida com o MESMO
 * corpo devolve a cobrança original (201) sem criar outra; mesma chave
 * com corpo diferente é 409 (hash do corpo, gap 6.2). A criação é atômica
 * (cobrança + lembretes + evento + chave numa transação), inclusive sob
 * corrida simultânea. Sem a chave, cada POST cria uma cobrança.
 */
function parseIdempotencyKey(request: FastifyRequest, reply: FastifyReply): string | undefined | null {
  const raw = request.headers['idempotency-key'];
  if (raw === undefined) return undefined;
  if (Array.isArray(raw) || !/^[A-Za-z0-9_-]{1,128}$/.test(raw)) {
    reply.code(400).send({ error: 'Idempotency-Key inválida (use 1–128 caracteres: letras, números, - e _)' });
    return null;
  }
  return raw;
}

/** Valida o token do portal (32 hex); responde 404 e retorna null se inválido (sem vazar existência). */
function parsePortalToken(reply: FastifyReply, value: string): string | null {
  const result = portalTokenParam.safeParse(value);
  if (!result.success) {
    reply.code(404).send({ error: 'Cobrança não encontrada' });
    return null;
  }
  return result.data;
}

/** Cobrança para o painel: nunca expõe o hash do token (14/12). O token
 * em claro só aparece uma vez, na criação/rotação. */
function adminCobranca(cobranca: Cobranca) {
  const { portalTokenHash: _hash, ...resto } = cobranca;
  return resto;
}

function portalView(cobranca: Cobranca, clienteNome: string) {
  return {
    descricao: cobranca.descricao,
    amountCents: cobranca.amountCents,
    vencimento: cobranca.vencimento,
    status: cobranca.status,
    brcode: cobranca.brcode,
    clienteNome,
    receiptText: cobranca.receiptText ?? null,
    paidAt: cobranca.paidAt ?? null,
  };
}

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { config, store, whatsapp } = options;
  const now = options.now ?? (() => new Date());
  // Limite de payload + timeouts (DoS por payload gigante / conexão lenta).
  const app = Fastify({ logger: process.env.LOG_JSON === '1' ? { redact: ['req.headers.authorization', 'req.headers["x-api-key"]'] } : false, // ESP-20 log JSON opt-in sem PII/segredo
    genReqId: (req) => { const h = req.headers['x-request-id']; return typeof h === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(h) ? h : Math.random().toString(36).slice(2, 10); }, bodyLimit: 256 * 1024, connectionTimeout: 30_000, requestTimeout: 30_000 });
  const sessions = new SessionStore();
  const loginLimiter = new LoginRateLimiter();
  // Rate limit geral da API/portal (por IP): 300 req/min em /v1/*, 60 req/min no portal público.
  const apiLimiter = new RateLimiter(300, 60_000);
  const portalLimiter = new RateLimiter(60, 60_000);

  // CSP restritiva via Helmet (o painel é React SPA servido aqui mesmo;
  // fontes externas só do Google Fonts, declarado no web/index.html).
  // HSTS, nosniff, referrer-policy e frameguard vêm dos padrões do Helmet.
  await app.register(fastifyHelmet, {
    frameguard: { action: 'deny' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
      },
    },
  });

  // --- Rate limit geral (antes da autenticação) ------------------------------

  // Observabilidade (ESP-05/20): request-id em toda resposta + métricas RED básicas.
  const metricas = { requisicoes: 0, erros5xx: 0 };
  app.addHook('onRequest', async (request, reply) => {
    metricas.requisicoes += 1;
    void reply.header('x-request-id', request.id);
  });
  app.addHook('onResponse', async (_request, reply) => {
    if (reply.statusCode >= 500) metricas.erros5xx += 1;
  });

  // Compressão gzip (ESP-05/15) sem dependência nova: só corpo textual
  // >1 KB, quando o cliente aceita e ainda não há content-encoding.
  app.addHook('onSend', async (request, reply, payload) => {
    const aceita = String(request.headers['accept-encoding'] ?? '').includes('gzip');
    const tipo = String(reply.getHeader('content-type') ?? '');
    if (aceita && typeof payload === 'string' && payload.length > 1024 &&
        /(json|text|javascript|css)/.test(tipo) && !reply.getHeader('content-encoding')) {
      const { gzipSync } = await import('node:zlib');
      void reply.header('content-encoding', 'gzip');
      void reply.header('vary', 'Accept-Encoding');
      reply.removeHeader('content-length');
      return gzipSync(payload);
    }
    return payload;
  });

  app.addHook('onRequest', async (request, reply) => {
    // Decisão SEMPRE pela rota casada pelo roteador, nunca pelo prefixo da
    // URL crua: /%76%31/clientes casa /v1/clientes no Fastify (percent-
    // decoding) e escapava de auth/CSRF/rate-limit (auditoria 13/12).
    const route = request.routeOptions?.url ?? '';
    if (route === '/health') return;
    const limiter = route.startsWith('/v1/') ? apiLimiter : route.startsWith('/p/') ? portalLimiter : null;
    if (!limiter) return;
    const retryAfter = limiter.check(request.ip);
    if (retryAfter > 0) {
      return reply
        .header('Retry-After', String(retryAfter))
        .code(429)
        .send({ error: 'Muitas requisições. Tente novamente em breve.' });
    }
  });

  // --- Auth: sessão por cookie + CSRF -------------------------------------
  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions?.url ?? '';
    if (route.startsWith('/v1/') && route !== '/v1/auth/login') {
      const cookieHeader = request.headers.cookie ?? '';
      const token = cookieHeader.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
      const session = sessions.get(token);
      if (!session) {
        return reply.code(401).send({ error: 'Não autenticado' });
      }
      (request as AuthedRequest).sessionEmail = session.email;
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        const csrf = request.headers['x-csrf-token'];
        if (csrf !== session.csrfToken) {
          return reply.code(403).send({ error: 'Token CSRF inválido' });
        }
      }
    }
  });

  // --- Saúde ----------------------------------------------------------------
  app.get('/v1/metrics', async () => ({ ...metricas, uptime_s: Math.round(process.uptime()) }));
  app.get('/health', async () => ({ ok: true, service: 'cobra-pix', whatsapp: whatsapp.kind }));

  // --- Auth -----------------------------------------------------------------
  app.post('/v1/auth/login', async (request, reply) => {
    const parsed = parseBody(loginSchema, request.body);
    if (!parsed.ok) return badRequest(reply, parsed.error);
    const key = `${request.ip}:${parsed.data.email.toLowerCase()}`;
    if (!loginLimiter.check(key)) {
      return reply
        .header('Retry-After', String(loginLimiter.retryAfterSeconds(key)))
        .code(429)
        .send({ error: 'Muitas tentativas. Tente novamente em 15 minutos.' });
    }
    // Timing (gap 6.4): verifica a senha SEMPRE (hash descartável quando
    // o e-mail não é o do admin) — o tempo não denuncia se o e-mail existe.
    const emailOk = parsed.data.email.toLowerCase() === config.adminEmail.toLowerCase();
    const passwordOk = await verifyAdminPassword(
      emailOk ? config.adminPasswordHash : DUMMY_PASSWORD_HASH,
      parsed.data.password,
    );
    const ok = emailOk && passwordOk;
    if (!ok) {
      loginLimiter.recordFailure(key);
      return reply.code(401).send({ error: 'E-mail ou senha inválidos' });
    }
    loginLimiter.recordSuccess(key);
    const { token, session } = sessions.create(parsed.data.email);
    const secure = config.nodeEnv === 'production' ? '; Secure' : '';
    return reply
      .header('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=43200${secure}`)
      .send({ ok: true, csrfToken: session.csrfToken, email: session.email });
  });

  app.post('/v1/auth/logout', async (request, reply) => {
    const cookieHeader = request.headers.cookie ?? '';
    const token = cookieHeader.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
    if (token) sessions.revoke(token);
    return reply
      .header('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`)
      .send({ ok: true });
  });

  app.get('/v1/me', async (request) => {
    return { email: (request as AuthedRequest).sessionEmail };
  });

  // --- Clientes --------------------------------------------------------------
  app.post('/v1/clientes', async (request, reply) => {
    const parsed = parseBody(clienteSchema, request.body);
    if (!parsed.ok) return badRequest(reply, parsed.error);
    const cliente = await store.createCliente(parsed.data);
    return reply.code(201).send(cliente);
  });

  app.get('/v1/clientes', async (request, reply) => {
    const parsed = paginationQuerySchema.safeParse(request.query);
    if (!parsed.success) return badRequest(reply, 'Consulta inválida');
    return store.listClientes(parsed.data.limit, parsed.data.offset);
  });

  app.get('/v1/clientes/:id', async (request, reply) => {
    const id = parseUuidParam(reply, (request.params as { id: string }).id);
    if (!id) return;
    const cliente = await store.getCliente(id);
    if (!cliente) return reply.code(404).send({ error: 'Cliente não encontrado' });
    return cliente;
  });

  app.put('/v1/clientes/:id', async (request, reply) => {
    const parsed = parseBody(clienteSchema, request.body);
    if (!parsed.ok) return badRequest(reply, parsed.error);
    const id = parseUuidParam(reply, (request.params as { id: string }).id);
    if (!id) return;
    const updated = await store.updateCliente(id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Cliente não encontrado' });
    return updated;
  });

  app.delete('/v1/clientes/:id', async (request, reply) => {
    const id = parseUuidParam(reply, (request.params as { id: string }).id);
    if (!id) return;
    const deleted = await store.deleteCliente(id);
    if (!deleted) return reply.code(404).send({ error: 'Cliente não encontrado' });
    return { ok: true };
  });

  // --- Cobranças --------------------------------------------------------------
  function assertPixConfigured(reply: FastifyReply): boolean {
    if (!config.pixKey || !config.pixReceiverName || !config.pixCity) {
      reply.code(400).send({
        error: 'Chave Pix não configurada. Defina PIX_KEY, PIX_RECEIVER_NAME e PIX_CITY no .env.',
      });
      return false;
    }
    return true;
  }

  app.post('/v1/cobrancas', async (request, reply) => {
    const idemKey = parseIdempotencyKey(request, reply);
    if (idemKey === null) return;
    const parsed = parseBody(cobrancaSchema, request.body);
    if (!parsed.ok) return badRequest(reply, parsed.error);
    if (!assertPixConfigured(reply)) return;
    const cliente = await store.getCliente(parsed.data.clienteId);
    if (!cliente) return reply.code(404).send({ error: 'Cliente não encontrado' });
    // txid: aleatório PRIMEIRO (o timestamp de 13 dígitos consumia o
    // slice(0,12) e o random nunca entrava — colisão no mesmo ms, 13/12).
    const txid = chargeTxid(randomBytes(16).toString('hex'));
    let brcode: string;
    try {
      brcode = buildBrCode({
        pixKey: config.pixKey,
        receiverName: config.pixReceiverName,
        city: config.pixCity,
        amountCents: parsed.data.amountCents,
        txid,
      });
    } catch {
      // Chave/nome/cidade Pix inválidos são erro de configuração do
      // operador (400 com orientação), nunca 500 (gap 6.5).
      return badRequest(
        reply,
        'Configuração Pix inválida: confira PIX_KEY (até 77 bytes), PIX_RECEIVER_NAME e PIX_CITY no .env.',
      );
    }
    // Criação atômica (gap 6.2): cobrança + lembretes + evento + chave de
    // idempotência (com hash do corpo) numa transação só.
    const bodyHash = createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex');
    const portalToken = newPortalToken();
    const result = await store.createChargeAtomic({
      data: {
        clienteId: parsed.data.clienteId,
        descricao: parsed.data.descricao,
        amountCents: parsed.data.amountCents,
        vencimento: parsed.data.vencimento,
        frequencia: parsed.data.frequencia,
        status: 'a_receber',
        brcode,
        portalToken,
      },
      reminders: reminderSchedule(parsed.data.vencimento),
      eventoPayload: {
        clienteId: parsed.data.clienteId,
        amountCents: parsed.data.amountCents,
        vencimento: parsed.data.vencimento,
      },
      idempotency: idemKey ? { key: idemKey, bodyHash } : undefined,
    });
    if (result.kind === 'conflict') {
      return reply
        .code(409)
        .send({ error: 'Idempotency-Key já usada com um corpo diferente' });
    }
    // Token em claro só nesta resposta (guardado só como hash). No replay
    // idempotente ele não pode ser recuperado: rotacione para um novo link.
    return reply.code(201).send({
      ...adminCobranca(result.cobranca),
      portalToken: result.kind === 'created' ? portalToken : null,
    });
  });

  app.get('/v1/cobrancas', async (request, reply) => {
    const parsed = listCobrancasQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      return badRequest(reply, first ? `${first.path.join('.')}: ${first.message}` : 'Consulta inválida');
    }
    const query = parsed.data;
    const lista = await store.listCobrancas({
      status: query.status,
      clienteId: query.clienteId,
      mes: query.mes,
      limit: query.limit,
      offset: query.offset,
    });
    return lista.map(adminCobranca);
  });

  app.get('/v1/cobrancas/:id', async (request, reply) => {
    const id = parseUuidParam(reply, (request.params as { id: string }).id);
    if (!id) return;
    const cobranca = await store.getCobranca(id);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    const eventos = await store.listEventos(cobranca.id);
    return { ...adminCobranca(cobranca), eventos };
  });

  app.post('/v1/cobrancas/:id/cancel', async (request, reply) => {
    const id = parseUuidParam(reply, (request.params as { id: string }).id);
    if (!id) return;
    const cobranca = await store.getCobranca(id);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    if (cobranca.status === 'recebida') {
      return reply.code(400).send({ error: 'Cobrança já recebida não pode ser cancelada' });
    }
    const updated = await store.transitionCobranca(
      cobranca.id,
      ['a_receber', 'atrasada', 'aguardando_confirmacao'],
      { status: 'cancelada' },
    );
    if (!updated) {
      return reply.code(409).send({ error: 'A cobrança mudou de status — recarregue e tente de novo' });
    }
    await store.addEvento('cobranca.cancelada', cobranca.id, {});
    return adminCobranca(updated);
  });

  app.post('/v1/cobrancas/:id/confirm', async (request, reply) => {
    const id = parseUuidParam(reply, (request.params as { id: string }).id);
    if (!id) return;
    const cobranca = await store.getCobranca(id);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    if (cobranca.status !== 'aguardando_confirmacao' && cobranca.status !== 'a_receber' && cobranca.status !== 'atrasada') {
      return reply.code(400).send({ error: `Cobrança com status ${cobranca.status} não pode ser confirmada` });
    }
    const result = await confirmPayment(
      { store, pixKey: config.pixKey, pixReceiverName: config.pixReceiverName, pixCity: config.pixCity },
      cobranca,
      (request as AuthedRequest).sessionEmail ?? config.adminEmail,
    );
    if (!result) {
      // Confirmação simultânea: outra requisição venceu a transição.
      return reply.code(409).send({ error: 'A cobrança já foi confirmada' });
    }
    return {
      ...adminCobranca(result.confirmed),
      proximaCobranca: result.next ? adminCobranca(result.next) : null,
    };
  });

  // Link do portal: rotacionar gera token novo e mata o anterior;
  // revogar mata o link sem gerar outro (14/12).
  app.post('/v1/cobrancas/:id/portal-token', async (request, reply) => {
    const id = parseUuidParam(reply, (request.params as { id: string }).id);
    if (!id) return;
    const token = await store.rotatePortalToken(id);
    if (!token) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    await store.addEvento('portal.token_rotacionado', id, {});
    return { portalToken: token, portalUrl: `${config.publicPortalUrl}/p/${token}` };
  });

  app.delete('/v1/cobrancas/:id/portal-token', async (request, reply) => {
    const id = parseUuidParam(reply, (request.params as { id: string }).id);
    if (!id) return;
    if (!(await store.revokePortalToken(id))) {
      return reply.code(404).send({ error: 'Cobrança não encontrada' });
    }
    await store.addEvento('portal.token_revogado', id, {});
    return { ok: true };
  });

  app.get('/v1/dashboard', async () => store.dashboardSummary(now().toISOString()));

  app.get('/v1/cobrancas.csv', async (_request, reply) => {
    // Teto com aviso (14/12): busca 1 a mais para detectar truncamento e
    // avisar no arquivo e nos headers — nunca truncar em silêncio.
    const LIMITE_CSV = 10_000;
    const busca = await store.listCobrancas({ limit: LIMITE_CSV + 1 });
    const truncado = busca.length > LIMITE_CSV;
    const cobrancas = busca.slice(0, LIMITE_CSV);
    const clientesBusca = await store.listClientes(LIMITE_CSV + 1);
    const clientesTruncado = clientesBusca.length > LIMITE_CSV;
    const clientes = new Map(
      clientesBusca.slice(0, LIMITE_CSV).map((c): [string, string] => [c.id, c.nome]),
    );
    const escape = (v: string) => {
      // Neutraliza injeção de fórmula (CSV injection): um campo que começa
      // com = + - @ (ou tab/CR) é avaliado como fórmula pelo Excel mesmo
      // entre aspas. O prefixo ' (apóstrofo) força o Excel a tratar como
      // texto. Achado do teste adversário (A21, 2026-12-07).
      const safe = /^[\t\r ]*[=+\-@]/.test(v) ? `'${v}` : v;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = ['cliente,descricao,valor_centavos,vencimento,status'];
    for (const c of cobrancas) {
      lines.push([
        escape(clientes.get(c.clienteId) ?? ''),
        escape(c.descricao),
        String(c.amountCents),
        c.vencimento,
        c.status,
      ].join(','));
    }
    if (truncado || clientesTruncado) {
      lines.push(
        `# AVISO: exportação truncada em ${LIMITE_CSV} registros` +
          `${clientesTruncado ? ' (clientes também)' : ''}; ` +
          'filtre por status/mês na API para exportar o restante.',
      );
    }
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="cobrancas.csv"')
      .header('X-Export-Truncated', String(truncado || clientesTruncado))
      .send(lines.join('\n') + '\n');
  });

  // --- Portal público (sem login, só por token) ------------------------------
  app.get('/p/:token', async (request, reply) => {
    const token = parsePortalToken(reply, (request.params as { token: string }).token);
    if (!token) return;
    const cobranca = await store.getCobrancaByToken(token);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    const cliente = await store.getCliente(cobranca.clienteId);
    return portalView(cobranca, cliente?.nome ?? 'Cliente');
  });

  app.get('/p/:token/qr', async (request, reply) => {
    const token = parsePortalToken(reply, (request.params as { token: string }).token);
    if (!token) return;
    const cobranca = await store.getCobrancaByToken(token);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    const png = await QRCode.toBuffer(cobranca.brcode, { type: 'png', width: 400, margin: 1 });
    return reply.header('Content-Type', 'image/png').send(png);
  });

  app.post('/p/:token/paid', async (request, reply) => {
    const parsed = parseBody(paidClaimSchema, request.body ?? {});
    if (!parsed.ok) return badRequest(reply, parsed.error);
    const token = parsePortalToken(reply, (request.params as { token: string }).token);
    if (!token) return;
    const cobranca = await store.getCobrancaByToken(token);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    if (cobranca.status === 'recebida') {
      return reply.code(400).send({ error: 'Esta cobrança já foi confirmada como recebida' });
    }
    if (cobranca.status === 'cancelada') {
      return reply.code(400).send({ error: 'Esta cobrança foi cancelada' });
    }
    // Gap 6.3: só a transição a_receber/atrasada -> aguardando_confirmacao
    // é aceita (condicional). Repetição não sobrescreve o comprovante nem
    // gera evento novo: 409. A resposta é a portalView enxuta do GET —
    // nunca a cobrança inteira (portalToken/clienteId não vazam).
    const updated = await store.transitionCobranca(
      cobranca.id,
      ['a_receber', 'atrasada'],
      {
        status: 'aguardando_confirmacao',
        receiptText: parsed.data.receiptText ?? null,
        claimedAt: now().toISOString(),
      },
    );
    if (!updated) {
      return reply
        .code(409)
        .send({ error: 'O pagamento já foi informado e aguarda confirmação' });
    }
    await store.addEvento('pagamento.reivindicado', cobranca.id, {
      temComprovante: Boolean(parsed.data.receiptText),
    });
    const cliente = await store.getCliente(updated.clienteId);
    return portalView(updated, cliente?.nome ?? 'Cliente');
  });

  // --- Front-end (painel + portal) -------------------------------------------
  const webDist = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');
  if (existsSync(join(webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((request, reply) => {
      // Sem rota casada aqui: normaliza percent-encoding antes de decidir,
      // para /%76%31/inexistente ser 404 JSON e não o HTML do painel.
      let pathname = request.url.split('?')[0] ?? '';
      try { pathname = decodeURIComponent(pathname); } catch { /* mantém cru */ }
      if (pathname.startsWith('/v1/') || pathname.startsWith('/p/') || pathname === '/health') {
        return reply.code(404).send({ error: 'Rota não encontrada' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
