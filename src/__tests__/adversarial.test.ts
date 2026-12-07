import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { buildApp } from '../server.js';
import { MemoryStore } from '../store.js';
import { LogProvider } from '../services/whatsapp/provider.js';
import { formatBRL, parseBRLToCents } from '../money.js';
import type { AppConfig } from '../config.js';
import type { FastifyInstance } from 'fastify';

/**
 * Teste adversário — cobra-pix (A21, baseline v2.3, 2026-12-07).
 *
 * Vetores contra autenticação/sessão/CSRF, validação de entrada, ciclo de
 * vida da cobrança, portal público e exportação CSV. Achados reais
 * corrigidos na mesma passada (regra 23) — ver docs/TESTE-ADVERSARIO.md.
 */
let app: FastifyInstance;
let adminHash: string;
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

async function login(email = 'admin@cobra-pix.local', password?: string) {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email, password: password ?? testPassword } });
  const body = res.json() as Record<string, unknown>;
  const setCookie = res.headers['set-cookie'];
  const cookie = Array.isArray(setCookie) ? setCookie[0] ?? '' : (setCookie ?? '');
  return {
    status: res.statusCode,
    auth: res.statusCode === 200 ? { cookie: cookie.split(';')[0]!, csrf: body.csrfToken as string } : undefined,
    body,
    setCookie: cookie,
  };
}

function authedHeaders(auth: Authed): Record<string, string> {
  return { cookie: auth.cookie, 'x-csrf-token': auth.csrf };
}

async function authed() {
  const r = await login();
  if (!r.auth) throw new Error('login de teste falhou');
  return r.auth;
}

async function makeCliente(auth: Authed, nome = 'João Cliente') {
  const res = await app.inject({
    method: 'POST', url: '/v1/clientes',
    headers: authedHeaders(auth),
    payload: { nome, whatsapp: '31999999999' },
  });
  return { status: res.statusCode, body: res.json() as { id: string } };
}

async function makeCobranca(auth: Authed, clienteId: string, overrides: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: 'POST', url: '/v1/cobrancas',
    headers: authedHeaders(auth),
    payload: { clienteId, descricao: 'Mensalidade', amountCents: 9990, vencimento: '2026-12-10', frequencia: 'mensal', ...overrides },
  });
  return { status: res.statusCode, body: res.json() as Record<string, unknown> };
}

describe('autenticação e sessão', () => {
  it('sem cookie → 401; cookie inválido → 401', async () => {
    const noCookie = await app.inject({ method: 'GET', url: '/v1/clientes' });
    expect(noCookie.statusCode).toBe(401);
    const bad = await app.inject({ method: 'GET', url: '/v1/clientes', headers: { cookie: 'cobra_session=token-invalido' } });
    expect(bad.statusCode).toBe(401);
  });

  it('login com senha errada → 401; e-mail errado → 401; e-mail inválido → 400; senha vazia → 400', async () => {
    expect((await login('admin@cobra-pix.local', 'senha-errada')).status).toBe(401);
    expect((await login('outro@cobra-pix.local', testPassword)).status).toBe(401);
    expect((await login('nao-e-email', testPassword)).status).toBe(400);
    expect((await login('admin@cobra-pix.local', '')).status).toBe(400);
  });

  it('login aceita e-mail em maiúsculas (comparação case-insensitive)', async () => {
    const r = await login('ADMIN@COBRA-PIX.LOCAL', testPassword);
    expect(r.status).toBe(200);
  });

  it('cookie de sessão é HttpOnly + SameSite=Lax + Path=/', async () => {
    const r = await login();
    expect(r.status).toBe(200);
    expect(r.setCookie).toMatch(/HttpOnly/);
    expect(r.setCookie).toMatch(/SameSite=Lax/);
    expect(r.setCookie).toMatch(/Path=\//);
    expect(r.setCookie).not.toMatch(/cobra_session=;/); // não é cookie vazio
  });

  it('logout revoga a sessão: o cookie passa a dar 401', async () => {
    const r = await login();
    const auth = r.auth!;
    const before = await app.inject({ method: 'GET', url: '/v1/me', headers: authedHeaders(auth) });
    expect(before.statusCode).toBe(200);
    const out = await app.inject({ method: 'POST', url: '/v1/auth/logout', headers: authedHeaders(auth) });
    expect(out.statusCode).toBe(200);
    const after = await app.inject({ method: 'GET', url: '/v1/me', headers: authedHeaders(auth) });
    expect(after.statusCode).toBe(401);
  });

  it('5 falhas de login bloqueiam a 6ª tentativa (429 com Retry-After) — mesmo com a senha certa', async () => {
    const victim = 'vitima@cobra-pix.local';
    for (let i = 0; i < 5; i++) {
      const r = await login(victim, 'errada');
      expect(r.status).toBe(401);
    }
    const blocked = await login(victim, 'errada');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/15 minutos/);
    const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: victim, password: 'errada' } });
    expect(res.headers['retry-after']).toBeDefined();
  });
});

describe('CSRF', () => {
  it('POST autenticado sem X-CSRF-Token → 403; com token errado → 403', async () => {
    const auth = await authed();
    const noCsrf = await app.inject({
      method: 'POST', url: '/v1/clientes',
      headers: { cookie: auth.cookie },
      payload: { nome: 'Sem CSRF', whatsapp: '31999999999' },
    });
    expect(noCsrf.statusCode).toBe(403);
    const wrong = await app.inject({
      method: 'POST', url: '/v1/clientes',
      headers: { cookie: auth.cookie, 'x-csrf-token': 'token-errado' },
      payload: { nome: 'CSRF errado', whatsapp: '31999999999' },
    });
    expect(wrong.statusCode).toBe(403);
  });

  it('token CSRF de outra sessão não vale (sessões isoladas)', async () => {
    const a = await login();
    const b = await login();
    const res = await app.inject({
      method: 'POST', url: '/v1/clientes',
      headers: { cookie: a.auth!.cookie, 'x-csrf-token': b.auth!.csrf },
      payload: { nome: 'CSRF cruzado', whatsapp: '31999999999' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('GET autenticado não exige CSRF', async () => {
    const auth = await authed();
    const res = await app.inject({ method: 'GET', url: '/v1/clientes', headers: { cookie: auth.cookie } });
    expect(res.statusCode).toBe(200);
  });
});

describe('validação de clientes', () => {
  it.each([
    ['nome vazio', { nome: '', whatsapp: '31999999999' }],
    ['nome com 121 caracteres', { nome: 'x'.repeat(121), whatsapp: '31999999999' }],
    ['whatsapp inválido', { nome: 'João', whatsapp: 'abc' }],
    ['whatsapp curto', { nome: 'João', whatsapp: '123' }],
    ['e-mail inválido', { nome: 'João', whatsapp: '31999999999', email: 'nao-e-email' }],
  ])('%s → 400', async (_label, payload) => {
    const auth = await authed();
    const res = await app.inject({ method: 'POST', url: '/v1/clientes', headers: authedHeaders(auth), payload });
    expect(res.statusCode).toBe(400);
  });

  it('nome com <script> é dado, não código: volta como JSON', async () => {
    const auth = await authed();
    const res = await app.inject({
      method: 'POST', url: '/v1/clientes',
      headers: authedHeaders(auth),
      payload: { nome: '<script>alert(1)</script>', whatsapp: '31999999999' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect((res.json() as { nome: string }).nome).toBe('<script>alert(1)</script>');
  });

  it('id não-UUID → 400; UUID inexistente → 404 (GET/PUT/DELETE)', async () => {
    const auth = await authed();
    for (const method of ['GET', 'PUT', 'DELETE'] as const) {
      const bad = await app.inject({ method, url: '/v1/clientes/nao-uuid', headers: authedHeaders(auth), payload: { nome: 'X', whatsapp: '31999999999' } });
      expect(bad.statusCode).toBe(400);
    }
    const missing = randomUUID();
    for (const method of ['GET', 'PUT', 'DELETE'] as const) {
      const res = await app.inject({ method, url: `/v1/clientes/${missing}`, headers: authedHeaders(auth), payload: { nome: 'X', whatsapp: '31999999999' } });
      expect(res.statusCode).toBe(404);
    }
  });

  it('SQL injection no id → 400 (validação UUID antes do banco)', async () => {
    const auth = await authed();
    const res = await app.inject({ method: 'GET', url: "/v1/clientes/'%20OR%20'1'%3D'1", headers: authedHeaders(auth) });
    expect(res.statusCode).toBe(400);
  });
});

describe('validação de cobranças', () => {
  it.each([
    ['valor zero', { amountCents: 0 }],
    ['valor negativo', { amountCents: -100 }],
    ['valor float', { amountCents: 25.9 }],
    ['valor acima do teto', { amountCents: 100_000_000_000 }],
    ['descrição vazia', { descricao: '' }],
    ['descrição com 201 caracteres', { descricao: 'x'.repeat(201) }],
    ['vencimento fora do formato', { vencimento: '10/12/2026' }],
    ['vencimento mês 13', { vencimento: '2026-13-10' }],
    ['vencimento dia 32', { vencimento: '2026-12-32' }],
    ['vencimento 30 de fevereiro', { vencimento: '2026-02-30' }],
    ['frequência inválida', { frequencia: 'diaria' }],
    ['clienteId não-UUID', { clienteId: 'nao-uuid' }],
  ])('%s → 400', async (_label, overrides) => {
    const auth = await authed();
    const { body } = await makeCliente(auth);
    const res = await makeCobranca(auth, body.id, overrides);
    expect(res.status).toBe(400);
  });

  it('cobrança para cliente inexistente → 404', async () => {
    const auth = await authed();
    const res = await makeCobranca(auth, randomUUID());
    expect(res.status).toBe(404);
  });

  it('cobrança válida → 201 com BR Code e portalToken', async () => {
    const auth = await authed();
    const { body } = await makeCliente(auth);
    const res = await makeCobranca(auth, body.id);
    expect(res.status).toBe(201);
    expect(res.body.brcode).toMatch(/^000201/);
    expect(res.body.portalToken).toMatch(/^[0-9a-f]{32}$/);
    expect(res.body.status).toBe('a_receber');
  });
});

describe('idempotência (A22)', () => {
  it('mesma Idempotency-Key duas vezes → mesma cobrança, sem duplicar', async () => {
    const auth = await authed();
    const { body } = await makeCliente(auth);
    const headers = { ...authedHeaders(auth), 'idempotency-key': `teste-${randomUUID()}` };
    const first = await app.inject({ method: 'POST', url: '/v1/cobrancas', headers, payload: { clienteId: body.id, descricao: 'Mensalidade', amountCents: 9990, vencimento: '2026-12-10', frequencia: 'avulsa' } });
    expect(first.statusCode).toBe(201);
    const second = await app.inject({ method: 'POST', url: '/v1/cobrancas', headers, payload: { clienteId: body.id, descricao: 'Mensalidade', amountCents: 9990, vencimento: '2026-12-10', frequencia: 'avulsa' } });
    expect(second.statusCode).toBe(201);
    expect((second.json() as { id: string }).id).toBe((first.json() as { id: string }).id);
    const list = await app.inject({ method: 'GET', url: '/v1/cobrancas', headers: authedHeaders(auth) });
    const mine = (list.json() as { id: string }[]).filter((c) => c.id === (first.json() as { id: string }).id);
    expect(mine.length).toBe(1);
  });

  it.each([
    ['com espaço', 'chave com espaco'],
    ['com 129 caracteres', 'k'.repeat(129)],
    ['vazia', ''],
  ])('Idempotency-Key %s → 400', async (_label, key) => {
    const auth = await authed();
    const { body } = await makeCliente(auth);
    const res = await app.inject({
      method: 'POST', url: '/v1/cobrancas',
      headers: { ...authedHeaders(auth), 'idempotency-key': key },
      payload: { clienteId: body.id, descricao: 'Mensalidade', amountCents: 9990, vencimento: '2026-12-10', frequencia: 'avulsa' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('ciclo de vida da cobrança', () => {
  it('confirmar cancelada → 400; cancelar recebida → 400; confirmar duas vezes → 400 na segunda', async () => {
    const auth = await authed();
    const { body: cliente } = await makeCliente(auth);
    const { body: cob } = await makeCobranca(auth, cliente.id);
    const id = cob.id as string;
    const cancel = await app.inject({ method: 'POST', url: `/v1/cobrancas/${id}/cancel`, headers: authedHeaders(auth), payload: {} });
    expect(cancel.statusCode).toBe(200);
    const confirmCancelled = await app.inject({ method: 'POST', url: `/v1/cobrancas/${id}/confirm`, headers: authedHeaders(auth), payload: {} });
    expect(confirmCancelled.statusCode).toBe(400);

    const { body: cob2 } = await makeCobranca(auth, cliente.id);
    const id2 = cob2.id as string;
    const first = await app.inject({ method: 'POST', url: `/v1/cobrancas/${id2}/confirm`, headers: authedHeaders(auth), payload: {} });
    expect(first.statusCode).toBe(200);
    expect((first.json() as { status: string }).status).toBe('recebida');
    const second = await app.inject({ method: 'POST', url: `/v1/cobrancas/${id2}/confirm`, headers: authedHeaders(auth), payload: {} });
    expect(second.statusCode).toBe(400);
    const cancelPaid = await app.inject({ method: 'POST', url: `/v1/cobrancas/${id2}/cancel`, headers: authedHeaders(auth), payload: {} });
    expect(cancelPaid.statusCode).toBe(400);
  });

  it('cancel/confirm de cobrança inexistente → 404', async () => {
    const auth = await authed();
    const id = randomUUID();
    expect((await app.inject({ method: 'POST', url: `/v1/cobrancas/${id}/cancel`, headers: authedHeaders(auth), payload: {} })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/v1/cobrancas/${id}/confirm`, headers: authedHeaders(auth), payload: {} })).statusCode).toBe(404);
  });
});

describe('portal público (só por token)', () => {
  it('token inválido (não-hex) → 404; token aleatório válido → 404 (sem vazar existência)', async () => {
    const bad = await app.inject({ method: 'GET', url: '/p/token-invalido' });
    expect(bad.statusCode).toBe(404);
    const random = await app.inject({ method: 'GET', url: `/p/${'a'.repeat(32)}` });
    expect(random.statusCode).toBe(404);
    expect(random.json()).toEqual(bad.json());
  });

  it('portal expõe só os campos públicos (sem portalToken, sem clienteId)', async () => {
    const auth = await authed();
    const { body: cliente } = await makeCliente(auth);
    const { body: cob } = await makeCobranca(auth, cliente.id);
    const res = await app.inject({ method: 'GET', url: `/p/${cob.portalToken as string}` });
    expect(res.statusCode).toBe(200);
    const view = res.json() as Record<string, unknown>;
    expect(view).not.toHaveProperty('portalToken');
    expect(view).not.toHaveProperty('clienteId');
    expect(view).not.toHaveProperty('id');
    expect(view.descricao).toBe('Mensalidade');
  });

  it('"Já paguei" em cobrança cancelada → 400; comprovante com 501 caracteres → 400', async () => {
    const auth = await authed();
    const { body: cliente } = await makeCliente(auth);
    const { body: cob } = await makeCobranca(auth, cliente.id);
    await app.inject({ method: 'POST', url: `/v1/cobrancas/${cob.id as string}/cancel`, headers: authedHeaders(auth), payload: {} });
    const paid = await app.inject({ method: 'POST', url: `/p/${cob.portalToken as string}/paid`, payload: { receiptText: 'comprovante' } });
    expect(paid.statusCode).toBe(400);
    const { body: cob2 } = await makeCobranca(auth, cliente.id);
    const long = await app.inject({ method: 'POST', url: `/p/${cob2.portalToken as string}/paid`, payload: { receiptText: 'x'.repeat(501) } });
    expect(long.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: `/p/${cob2.portalToken as string}/paid`, payload: { receiptText: 'pago via Pix' } });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { status: string }).status).toBe('aguardando_confirmacao');
  });

  it('QR do portal de cobrança inexistente → 404', async () => {
    const res = await app.inject({ method: 'GET', url: `/p/${'b'.repeat(32)}/qr` });
    expect(res.statusCode).toBe(404);
  });
});

describe('exportação CSV — injeção de fórmula', () => {
  it('nome/descrição começando com = + - @ não vira fórmula no Excel', async () => {
    const auth = await authed();
    const { body: cliente } = await makeCliente(auth, '=2+2');
    await makeCobranca(auth, cliente.id, { descricao: '@SUM(A1:A10)' });
    const res = await app.inject({ method: 'GET', url: '/v1/cobrancas.csv', headers: authedHeaders(auth) });
    expect(res.statusCode).toBe(200);
    const lines = res.body.split('\n').filter(Boolean);
    const dataLine = lines.find((l) => l.includes('2+2'));
    expect(dataLine).toBeDefined();
    // Nenhum campo pode começar com = + - @ (mesmo entre aspas, o Excel avalia).
    for (const field of dataLine!.split(',')) {
      expect(field.replace(/^"/, '')).not.toMatch(/^[=+\-@]/);
    }
    expect(dataLine).toContain("'=2+2");
    expect(dataLine).toContain("'@SUM(A1:A10)");
  });
});

describe('dinheiro — entradas hostis (unidade)', () => {
  it('formatBRL rejeita negativo e float', () => {
    expect(() => formatBRL(-1)).toThrow();
    expect(() => formatBRL(25.9)).toThrow();
    expect(formatBRL(0)).toBe('R$ 0,00');
    expect(formatBRL(2599)).toBe('R$ 25,99');
  });

  it('parseBRLToCents rejeita texto, negativo e infinito; aceita milhar brasileiro', () => {
    expect(() => parseBRLToCents('abc')).toThrow();
    expect(() => parseBRLToCents(-5)).toThrow();
    expect(() => parseBRLToCents(Number.POSITIVE_INFINITY)).toThrow();
    expect(parseBRLToCents('1.000,00')).toBe(100000);
    expect(parseBRLToCents('R$ 25,99')).toBe(2599);
    expect(parseBRLToCents(25.99)).toBe(2599);
  });
});

describe('robustez de payload', () => {
  it('payload acima de 256 KB → 413; JSON malformado → 400', async () => {
    const auth = await authed();
    const big = await app.inject({
      method: 'POST', url: '/v1/clientes',
      headers: authedHeaders(auth),
      payload: { nome: 'x'.repeat(300 * 1024), whatsapp: '31999999999' },
    });
    expect(big.statusCode).toBe(413);
    const bad = await app.inject({
      method: 'POST', url: '/v1/clientes',
      headers: { ...authedHeaders(auth), 'content-type': 'application/json' },
      payload: '{nao-json',
    });
    expect(bad.statusCode).toBe(400);
  });

  it('listagem com status inválido / clienteId não-UUID / mês inválido → 400', async () => {
    const auth = await authed();
    for (const q of ['status=invalido', 'clienteId=nao-uuid', 'mes=2026-13', 'mes=dezembro']) {
      const res = await app.inject({ method: 'GET', url: `/v1/cobrancas?${q}`, headers: authedHeaders(auth) });
      expect(res.statusCode).toBe(400);
    }
  });
});
