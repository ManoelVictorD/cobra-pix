import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { buildApp } from '../server.js';
import { MemoryStore } from '../store.js';
import { LogProvider } from '../services/whatsapp/provider.js';
import type { AppConfig } from '../config.js';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;
let adminHash: string;
/** Senha de teste gerada por execução — nunca um literal no código. */
let testPassword: string;

const TEST_CONFIG = (hash: string): AppConfig => ({
  port: 3000,
  nodeEnv: 'test',
  publicPortalUrl: 'http://localhost:3000',
  databaseUrl: '',
  adminEmail: 'admin@cobra-pix.local',
  adminPasswordHash: hash,
  pixKey: 'mei@email.com',
  pixReceiverName: 'MEI Teste',
  pixCity: 'Belo Horizonte',
  whatsappProvider: 'log',
  whatsappCloudToken: '',
  whatsappPhoneNumberId: '',
  baileysAuthDir: './data/test-auth',
});

beforeAll(async () => {
  testPassword = `teste-${randomUUID()}`;
  adminHash = await argon2.hash(testPassword);
  app = await buildApp({ config: TEST_CONFIG(adminHash), store: new MemoryStore(), whatsapp: new LogProvider() });
});

interface Authed {
  cookie: string;
  csrf: string;
}

async function login(email = 'admin@cobra-pix.local', password?: string): Promise<{ status: number; auth?: Authed; body: Record<string, unknown> }> {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: password ?? testPassword } });
  const body = res.json() as Record<string, unknown>;
  const setCookie = res.headers['set-cookie'];
  const cookie = Array.isArray(setCookie) ? setCookie[0] ?? '' : (setCookie ?? '');
  return {
    status: res.statusCode,
    auth: res.statusCode === 200 ? { cookie: cookie.split(';')[0]!, csrf: body.csrfToken as string } : undefined,
    body,
  };
}

function authedHeaders(auth: Authed): Record<string, string> {
  return { cookie: auth.cookie, 'x-csrf-token': auth.csrf };
}

async function makeCliente(auth: Authed) {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/clientes',
    headers: authedHeaders(auth),
    payload: { nome: 'João Cliente', whatsapp: '31999999999' },
  });
  return res.json() as { id: string };
}

async function makeCobranca(auth: Authed, clienteId: string, vencimento = '2026-12-10') {
  const res = await app.inject({
    method: 'POST',
    url: '/v1/cobrancas',
    headers: authedHeaders(auth),
    payload: { clienteId, descricao: 'Mensalidade', amountCents: 9990, vencimento, frequencia: 'mensal' },
  });
  return { status: res.statusCode, body: res.json() as Record<string, unknown> };
}

describe('saúde', () => {
  it('GET /health responde ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, service: 'cobra-pix' });
  });
});

describe('auth', () => {
  it('login com senha errada -> 401', async () => {
    const { status } = await login('admin@cobra-pix.local', 'errada');
    expect(status).toBe(401);
  });

  it('login com e-mail errado -> 401', async () => {
    const { status } = await login('outro@cobra-pix.local', testPassword);
    expect(status).toBe(401);
  });

  it('login certo -> 200 com csrf e cookie de sessão', async () => {
    const { status, auth } = await login();
    expect(status).toBe(200);
    expect(auth?.csrf).toBeTruthy();
    expect(auth?.cookie).toContain('cobra_session=');
  });

  it('rota protegida sem login -> 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/v1/clientes' });
    expect(res.statusCode).toBe(401);
  });

  it('POST autenticado sem CSRF -> 403', async () => {
    const { auth } = await login();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers: { cookie: auth!.cookie },
      payload: { nome: 'X', whatsapp: '31999999999' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('após 5 logins errados, o 6º é bloqueado (429)', async () => {
    const email = 'bloqueio@cobra-pix.local';
    for (let i = 0; i < 5; i++) {
      const r = await login(email, 'errada');
      expect(r.status).toBe(401);
    }
    const blocked = await login(email, 'errada');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Muitas tentativas/);
  });

  it('bloqueio de login inclui Retry-After', async () => {
    const email = 'bloqueio-retry@cobra-pix.local';
    for (let i = 0; i < 5; i++) {
      await login(email, 'errada');
    }
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: 'errada' },
    });
    expect(res.statusCode).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('clientes', () => {
  it('cria e lista clientes', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    expect(cliente.id).toBeTruthy();
    const list = await app.inject({ method: 'GET', url: '/v1/clientes', headers: authedHeaders(auth!) });
    expect(list.statusCode).toBe(200);
    expect((list.json() as unknown[]).length).toBeGreaterThanOrEqual(1);
  });

  it('rejeita WhatsApp inválido (400)', async () => {
    const { auth } = await login();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/clientes',
      headers: authedHeaders(auth!),
      payload: { nome: 'X', whatsapp: 'abc' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('excluir cliente apaga as cobranças associadas', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const cob = await makeCobranca(auth!, cliente.id);
    expect(cob.status).toBe(201);
    const del = await app.inject({ method: 'DELETE', url: `/v1/clientes/${cliente.id}`, headers: authedHeaders(auth!) });
    expect(del.statusCode).toBe(200);
    const gone = await app.inject({ method: 'GET', url: `/v1/cobrancas/${cob.body.id as string}`, headers: authedHeaders(auth!) });
    expect(gone.statusCode).toBe(404);
  });
});

describe('cobranças', () => {
  it('cria cobrança com BR Code e portal_token', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const { status, body } = await makeCobranca(auth!, cliente.id);
    expect(status).toBe(201);
    expect(body.brcode as string).toMatch(/^000201/);
    expect(body.portalToken as string).toHaveLength(32);
    expect(body.status).toBe('a_receber');
  });

  it('rejeita valor zero ou negativo (400)', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/cobrancas',
      headers: authedHeaders(auth!),
      payload: { clienteId: cliente.id, descricao: 'X', amountCents: 0, vencimento: '2026-12-10', frequencia: 'avulsa' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('dashboard soma a receber e recebido', async () => {
    const { auth } = await login();
    const res = await app.inject({ method: 'GET', url: '/v1/dashboard', headers: authedHeaders(auth!) });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(typeof body.aReceberCents).toBe('number');
    expect(Array.isArray(body.byMonth)).toBe(true);
  });

  it('exporta CSV com as cobranças (sem portal_token)', async () => {
    const { auth } = await login();
    const res = await app.inject({ method: 'GET', url: '/v1/cobrancas.csv', headers: authedHeaders(auth!) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.body).toContain('cliente,descricao,valor_centavos,vencimento,status');
    expect(res.body).not.toContain('portal_token');
  });
});

describe('idempotência (A22)', () => {
  it('mesma Idempotency-Key cria só uma cobrança (replay devolve a original)', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const payload = { clienteId: cliente.id, descricao: 'Mensalidade', amountCents: 9990, vencimento: '2026-12-10', frequencia: 'mensal' };
    const headers = { ...authedHeaders(auth!), 'idempotency-key': 'teste-chave-unica-1' };
    const first = await app.inject({ method: 'POST', url: '/v1/cobrancas', headers, payload });
    expect(first.statusCode).toBe(201);
    const firstBody = first.json() as Record<string, unknown>;
    // Replay com o MESMO corpo: devolve a original, sem criar outra.
    const second = await app.inject({ method: 'POST', url: '/v1/cobrancas', headers, payload });
    expect(second.statusCode).toBe(201);
    const secondBody = second.json() as Record<string, unknown>;
    expect(secondBody.id).toBe(firstBody.id);
    expect(secondBody.descricao).toBe('Mensalidade');
    // Mesma chave com corpo DIFERENTE: conflito 409 (hash do corpo, gap 6.2).
    const conflict = await app.inject({
      method: 'POST',
      url: '/v1/cobrancas',
      headers,
      payload: { ...payload, descricao: 'Outra descrição', amountCents: 12345 },
    });
    expect(conflict.statusCode).toBe(409);
    const list = await app.inject({ method: 'GET', url: '/v1/cobrancas', headers: authedHeaders(auth!) });
    const rows = list.json() as Array<Record<string, unknown>>;
    expect(rows.filter((r) => r.id === firstBody.id)).toHaveLength(1);
  });

  it('Idempotency-Key inválida -> 400', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/cobrancas',
      headers: { ...authedHeaders(auth!), 'idempotency-key': 'chave com espaços!' },
      payload: { clienteId: cliente.id, descricao: 'X', amountCents: 100, vencimento: '2026-12-10', frequencia: 'avulsa' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('sem Idempotency-Key, dois POSTs criam duas cobranças (comportamento atual)', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const first = await makeCobranca(auth!, cliente.id);
    const second = await makeCobranca(auth!, cliente.id);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.id).not.toBe(second.body.id);
  });
});

describe('portal público', () => {
  it('token errado -> 404 sem vazar existência', async () => {
    const res = await app.inject({ method: 'GET', url: '/p/token-que-nao-existe' });
    expect(res.statusCode).toBe(404);
    const res2 = await app.inject({ method: 'POST', url: '/p/token-que-nao-existe/paid', payload: {} });
    expect(res2.statusCode).toBe(404);
  });

  it('portal mostra só os dados da própria cobrança', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const { body } = await makeCobranca(auth!, cliente.id);
    const portal = await app.inject({ method: 'GET', url: `/p/${body.portalToken as string}` });
    expect(portal.statusCode).toBe(200);
    const data = portal.json() as Record<string, unknown>;
    expect(data.amountCents).toBe(9990);
    expect(data.brcode).toBeTruthy();
    expect(data).not.toHaveProperty('clienteId');
    expect(data).not.toHaveProperty('portalToken');
  });

  it('QR do portal retorna PNG', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const { body } = await makeCobranca(auth!, cliente.id);
    const qr = await app.inject({ method: 'GET', url: `/p/${body.portalToken as string}/qr` });
    expect(qr.statusCode).toBe(200);
    expect(qr.headers['content-type']).toBe('image/png');
  });

  it('fluxo completo: já paguei -> confirmar do dono -> recebida + próxima recorrente', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const { body } = await makeCobranca(auth!, cliente.id, '2026-12-06');
    const token = body.portalToken as string;
    const id = body.id as string;

    const claim = await app.inject({
      method: 'POST',
      url: `/p/${token}/paid`,
      payload: { receiptText: 'comprovante: pix 06/12 R$ 99,90' },
    });
    expect(claim.statusCode).toBe(200);
    expect((claim.json() as Record<string, unknown>).status).toBe('aguardando_confirmacao');

    const confirm = await app.inject({
      method: 'POST',
      url: `/v1/cobrancas/${id}/confirm`,
      headers: authedHeaders(auth!),
      payload: {},
    });
    expect(confirm.statusCode).toBe(200);
    const confirmed = confirm.json() as Record<string, unknown>;
    expect(confirmed.status).toBe('recebida');
    expect(confirmed.paidConfirmedBy).toBe('admin@cobra-pix.local');
    const next = confirmed.proximaCobranca as Record<string, unknown> | null;
    expect(next).toBeTruthy();
    expect(next!.vencimento).toBe('2027-01-06');
    expect(next!.status).toBe('a_receber');
  });

  it('confirmar sem login -> 401', async () => {
    const { auth } = await login();
    const cliente = await makeCliente(auth!);
    const { body } = await makeCobranca(auth!, cliente.id);
    const res = await app.inject({ method: 'POST', url: `/v1/cobrancas/${body.id as string}/confirm`, payload: {} });
    expect(res.statusCode).toBe(401);
  });
});

describe('camadas adicionais de segurança', () => {
  it('respostas carregam security headers (Helmet + CSP)', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['strict-transport-security']).toBeTruthy();
    expect(res.headers['referrer-policy']).toBeTruthy();
    const csp = String(res.headers['content-security-policy'] ?? '');
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('fonts.googleapis.com');
    // ESP-04 18/12: script-src só 'self', sem unsafe-inline/eval.
    const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src')) ?? '';
    expect(scriptSrc).toBe("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
  });

  it('GET /v1/clientes/:id com id inválido -> 400', async () => {
    const { auth } = await login();
    const res = await app.inject({ method: 'GET', url: '/v1/clientes/nao-e-uuid', headers: authedHeaders(auth!) });
    expect(res.statusCode).toBe(400);
  });

  it('GET /v1/cobrancas com status inválido -> 400', async () => {
    const { auth } = await login();
    const res = await app.inject({ method: 'GET', url: '/v1/cobrancas?status=invalido', headers: authedHeaders(auth!) });
    expect(res.statusCode).toBe(400);
  });

  it('GET /v1/cobrancas com mes fora do formato -> 400', async () => {
    const { auth } = await login();
    const res = await app.inject({ method: 'GET', url: '/v1/cobrancas?mes=12-2026', headers: authedHeaders(auth!) });
    expect(res.statusCode).toBe(400);
  });

  it('portal com token fora do formato -> 404 (sem vazar existência)', async () => {
    const res = await app.inject({ method: 'GET', url: '/p/xyz' });
    expect(res.statusCode).toBe(404);
  });
});
