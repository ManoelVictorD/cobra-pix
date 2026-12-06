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
 * autenticado; rate limit no login; portal só por token aleatório de 128 bits
 * (token errado -> 404, sem vazar existência); sem log de dado pessoal.
 */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyHelmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { z } from 'zod';
import { buildBrCode } from './brcode.js';
import type { AppConfig } from './config.js';
import { LoginRateLimiter, SESSION_COOKIE, SessionStore, verifyAdminPassword } from './auth.js';
import { reminderSchedule, chargeTxid } from './services/billing.js';
import { confirmPayment } from './services/payments.js';
import { cobrancaSchema, clienteSchema, loginSchema, paidClaimSchema } from './schemas.js';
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
  const app = Fastify({ logger: false });
  const sessions = new SessionStore();
  const loginLimiter = new LoginRateLimiter();

  await app.register(fastifyHelmet, { contentSecurityPolicy: false });

  // --- Auth: sessão por cookie + CSRF -------------------------------------
  app.addHook('onRequest', async (request, reply) => {
    const url = request.url;
    if (url.startsWith('/v1/') && url !== '/v1/auth/login') {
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
  app.get('/health', async () => ({ ok: true, service: 'cobra-pix', whatsapp: whatsapp.kind }));

  // --- Auth -----------------------------------------------------------------
  app.post('/v1/auth/login', async (request, reply) => {
    const parsed = parseBody(loginSchema, request.body);
    if (!parsed.ok) return badRequest(reply, parsed.error);
    const key = `${request.ip}:${parsed.data.email.toLowerCase()}`;
    if (!loginLimiter.check(key)) {
      return reply.code(429).send({ error: 'Muitas tentativas. Tente novamente em 5 minutos.' });
    }
    const ok =
      parsed.data.email.toLowerCase() === config.adminEmail.toLowerCase() &&
      (await verifyAdminPassword(config.adminPasswordHash, parsed.data.password));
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

  app.get('/v1/clientes', async () => store.listClientes());

  app.get('/v1/clientes/:id', async (request, reply) => {
    const cliente = await store.getCliente((request.params as { id: string }).id);
    if (!cliente) return reply.code(404).send({ error: 'Cliente não encontrado' });
    return cliente;
  });

  app.put('/v1/clientes/:id', async (request, reply) => {
    const parsed = parseBody(clienteSchema, request.body);
    if (!parsed.ok) return badRequest(reply, parsed.error);
    const updated = await store.updateCliente((request.params as { id: string }).id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Cliente não encontrado' });
    return updated;
  });

  app.delete('/v1/clientes/:id', async (request, reply) => {
    const deleted = await store.deleteCliente((request.params as { id: string }).id);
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
    const parsed = parseBody(cobrancaSchema, request.body);
    if (!parsed.ok) return badRequest(reply, parsed.error);
    if (!assertPixConfigured(reply)) return;
    const cliente = await store.getCliente(parsed.data.clienteId);
    if (!cliente) return reply.code(404).send({ error: 'Cliente não encontrado' });
    const txid = chargeTxid(`${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const cobranca = await store.createCobranca({
      clienteId: parsed.data.clienteId,
      descricao: parsed.data.descricao,
      amountCents: parsed.data.amountCents,
      vencimento: parsed.data.vencimento,
      frequencia: parsed.data.frequencia,
      status: 'a_receber',
      brcode: buildBrCode({
        pixKey: config.pixKey,
        receiverName: config.pixReceiverName,
        city: config.pixCity,
        amountCents: parsed.data.amountCents,
        txid,
      }),
      portalToken: newPortalToken(),
    });
    await store.scheduleReminders(cobranca.id, reminderSchedule(cobranca.vencimento));
    await store.addEvento('cobranca.criada', cobranca.id, {
      clienteId: cobranca.clienteId,
      amountCents: cobranca.amountCents,
      vencimento: cobranca.vencimento,
    });
    return reply.code(201).send(cobranca);
  });

  app.get('/v1/cobrancas', async (request) => {
    const query = request.query as { status?: string; clienteId?: string; mes?: string };
    return store.listCobrancas({
      status: query.status as Cobranca['status'] | undefined,
      clienteId: query.clienteId,
      mes: query.mes,
    });
  });

  app.get('/v1/cobrancas/:id', async (request, reply) => {
    const cobranca = await store.getCobranca((request.params as { id: string }).id);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    const eventos = await store.listEventos(cobranca.id);
    return { ...cobranca, eventos };
  });

  app.post('/v1/cobrancas/:id/cancel', async (request, reply) => {
    const cobranca = await store.getCobranca((request.params as { id: string }).id);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    if (cobranca.status === 'recebida') {
      return reply.code(400).send({ error: 'Cobrança já recebida não pode ser cancelada' });
    }
    const updated = await store.updateCobranca(cobranca.id, { status: 'cancelada' });
    await store.addEvento('cobranca.cancelada', cobranca.id, {});
    return updated;
  });

  app.post('/v1/cobrancas/:id/confirm', async (request, reply) => {
    const cobranca = await store.getCobranca((request.params as { id: string }).id);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    if (cobranca.status !== 'aguardando_confirmacao' && cobranca.status !== 'a_receber' && cobranca.status !== 'atrasada') {
      return reply.code(400).send({ error: `Cobrança com status ${cobranca.status} não pode ser confirmada` });
    }
    const result = await confirmPayment(
      { store, pixKey: config.pixKey, pixReceiverName: config.pixReceiverName, pixCity: config.pixCity },
      cobranca,
      (request as AuthedRequest).sessionEmail ?? config.adminEmail,
    );
    return { ...result.confirmed, proximaCobranca: result.next };
  });

  app.get('/v1/dashboard', async () => store.dashboardSummary(now().toISOString()));

  app.get('/v1/cobrancas.csv', async (_request, reply) => {
    const cobrancas = await store.listCobrancas();
    const clientes = new Map((await store.listClientes()).map((c): [string, string] => [c.id, c.nome]));
    const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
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
    return reply.header('Content-Type', 'text/csv; charset=utf-8').send(lines.join('\n') + '\n');
  });

  // --- Portal público (sem login, só por token) ------------------------------
  app.get('/p/:token', async (request, reply) => {
    const cobranca = await store.getCobrancaByToken((request.params as { token: string }).token);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    const cliente = await store.getCliente(cobranca.clienteId);
    return portalView(cobranca, cliente?.nome ?? 'Cliente');
  });

  app.get('/p/:token/qr', async (request, reply) => {
    const cobranca = await store.getCobrancaByToken((request.params as { token: string }).token);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    const png = await QRCode.toBuffer(cobranca.brcode, { type: 'png', width: 400, margin: 1 });
    return reply.header('Content-Type', 'image/png').send(png);
  });

  app.post('/p/:token/paid', async (request, reply) => {
    const parsed = parseBody(paidClaimSchema, request.body ?? {});
    if (!parsed.ok) return badRequest(reply, parsed.error);
    const cobranca = await store.getCobrancaByToken((request.params as { token: string }).token);
    if (!cobranca) return reply.code(404).send({ error: 'Cobrança não encontrada' });
    if (cobranca.status === 'recebida') {
      return reply.code(400).send({ error: 'Esta cobrança já foi confirmada como recebida' });
    }
    if (cobranca.status === 'cancelada') {
      return reply.code(400).send({ error: 'Esta cobrança foi cancelada' });
    }
    const updated = await store.updateCobranca(cobranca.id, {
      status: 'aguardando_confirmacao',
      receiptText: parsed.data.receiptText ?? null,
      claimedAt: now().toISOString(),
    });
    await store.addEvento('pagamento.reivindicado', cobranca.id, {
      temComprovante: Boolean(parsed.data.receiptText),
    });
    return updated;
  });

  // --- Front-end (painel + portal) -------------------------------------------
  const webDist = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist');
  if (existsSync(join(webDist, 'index.html'))) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/' });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/v1/') || request.url.startsWith('/p/') || request.url === '/health') {
        return reply.code(404).send({ error: 'Rota não encontrada' });
      }
      return reply.sendFile('index.html');
    });
  }

  return app;
}
