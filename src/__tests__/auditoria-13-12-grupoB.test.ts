/**
 * Auditoria quíntupla 13/12 (grupo B) — regressões:
 * 1. BLOQUEANTE: bypass de auth/CSRF por path percent-encoded (/%76%31/...).
 * 2. txid colidia (random descartado pelo slice sobre o timestamp).
 * 3. Bloqueio de login evictável por flood de chaves.
 * 4. CSV: fórmula com espaço antes não era neutralizada.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { buildApp } from '../server.js';
import { MemoryStore } from '../store.js';
import { LoginRateLimiter } from '../auth.js';
import { LogProvider } from '../services/whatsapp/provider.js';
import type { AppConfig } from '../config.js';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance;
let store: MemoryStore;
let password: string;

beforeAll(async () => {
  password = `teste-${randomUUID()}`;
  const hash = await argon2.hash(password);
  store = new MemoryStore();
  const config: AppConfig = {
    port: 3000, nodeEnv: 'test', publicPortalUrl: 'http://localhost:3000',
    databaseUrl: '', adminEmail: 'admin@cobra-pix.local', adminPasswordHash: hash,
    pixKey: 'mei@email.com', pixReceiverName: 'MEI Teste', pixCity: 'Belo Horizonte',
    whatsappProvider: 'log', whatsappCloudToken: '', whatsappPhoneNumberId: '',
    baileysAuthDir: './data/test-auth',
  };
  app = await buildApp({ config, store, whatsapp: new LogProvider() });
});

async function login() {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'admin@cobra-pix.local', password } });
  const cookie = String(res.headers['set-cookie']).split(';')[0]!;
  return { cookie, csrf: (res.json() as { csrfToken: string }).csrfToken };
}

describe('auth por rota casada (path percent-encoded não escapa)', () => {
  const id = randomUUID();
  const rotas: Array<[string, string, unknown?]> = [
    ['GET', '/%76%31/clientes'],
    ['POST', '/%76%31/clientes', { nome: 'X', whatsapp: '31999999999' }],
    ['GET', `/%76%31/clientes/${id}`],
    ['PUT', `/%76%31/clientes/${id}`, { nome: 'X', whatsapp: '31999999999' }],
    ['DELETE', `/%76%31/clientes/${id}`],
    ['GET', '/%76%31/cobrancas'],
    ['POST', '/%76%31/cobrancas', {}],
    ['GET', `/%76%31/cobrancas/${id}`],
    ['POST', `/%76%31/cobrancas/${id}/cancel`, {}],
    ['POST', `/%76%31/cobrancas/${id}/confirm`, {}],
    ['GET', '/%76%31/dashboard'],
    ['GET', '/%76%31/cobrancas.csv'],
    ['GET', '/%76%31/me'],
    ['POST', '/%76%31/auth/logout', {}],
    // variantes de encoding em outros segmentos
    ['GET', '/v1/%63lientes'],
    ['GET', '/%76%31/%63obrancas.csv'],
  ];
  for (const [method, url, payload] of rotas) {
    it(`${method} ${url} sem sessão -> 401`, async () => {
      const res = await app.inject({ method: method as never, url, payload: payload as never });
      expect(res.statusCode).toBe(401);
    });
  }

  it('POST codificado com sessão mas sem CSRF -> 403', async () => {
    const { cookie } = await login();
    const res = await app.inject({
      method: 'POST', url: '/%76%31/clientes',
      headers: { cookie }, payload: { nome: 'X', whatsapp: '31999999999' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('login codificado continua público (rota casada é a de login)', async () => {
    const res = await app.inject({
      method: 'POST', url: '/%76%31/auth/login',
      payload: { email: 'admin@cobra-pix.local', password },
    });
    expect(res.statusCode).toBe(200);
  });

  it('portal codificado conta no limiter do portal (60/min)', async () => {
    const token = 'a'.repeat(32);
    let last = 0;
    for (let i = 0; i < 61; i++) {
      const res = await app.inject({ method: 'GET', url: `/%70/${token}` });
      last = res.statusCode;
    }
    expect(last).toBe(429);
  });
});

describe('txid único por cobrança', () => {
  it('100 cobranças geram 100 txids distintos no BR Code', async () => {
    const { cookie, csrf } = await login();
    const headers = { cookie, 'x-csrf-token': csrf };
    const cli = await app.inject({ method: 'POST', url: '/v1/clientes', headers, payload: { nome: 'Txid', whatsapp: '31999999999' } });
    const clienteId = (cli.json() as { id: string }).id;
    const txids = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const res = await app.inject({
        method: 'POST', url: '/v1/cobrancas', headers,
        payload: { clienteId, descricao: `c${i}`, amountCents: 100, vencimento: '2027-01-10', frequencia: 'avulsa' },
      });
      expect(res.statusCode).toBe(201);
      const brcode = (res.json() as { brcode: string }).brcode;
      const m = brcode.match(/CPX-[a-z0-9]+/);
      expect(m).toBeTruthy();
      txids.add(m![0]);
    }
    expect(txids.size).toBe(100);
  });
});

describe('CSV neutraliza fórmula com espaço/tab antes', () => {
  it('" =2+5" sai prefixado com apóstrofo', async () => {
    await store.createCliente({ nome: ' =2+5', whatsapp: '31999999999' });
    const { cookie, csrf } = await login();
    const headers = { cookie, 'x-csrf-token': csrf };
    const clientes = await store.listClientes(10_000);
    const alvo = clientes.find((c) => c.nome === ' =2+5')!;
    await app.inject({
      method: 'POST', url: '/v1/cobrancas', headers,
      payload: { clienteId: alvo.id, descricao: 'teste', amountCents: 100, vencimento: '2027-01-10', frequencia: 'avulsa' },
    });
    const res = await app.inject({ method: 'GET', url: '/v1/cobrancas.csv', headers });
    expect(res.body).toContain(`"' =2+5"`);
  });
});

describe('LoginRateLimiter: bloqueio não é evictável por flood', () => {
  it('10.050 chaves inventadas não desbloqueiam a vítima', () => {
    const limiter = new LoginRateLimiter();
    const now = Date.now();
    for (let i = 0; i < 5; i++) limiter.recordFailure('vitima@x:1.1.1.1', now);
    expect(limiter.check('vitima@x:1.1.1.1', now)).toBe(false);
    for (let i = 0; i < 10_050; i++) limiter.recordFailure(`flood${i}@x:2.2.2.2`, now);
    expect(limiter.check('vitima@x:1.1.1.1', now)).toBe(false);
    expect(limiter.size).toBeLessThanOrEqual(10_000);
  });

  it('mapa cheio recusa chave nova (fail-closed) sem evictar bloqueio', () => {
    const limiter = new LoginRateLimiter();
    const now = Date.now();
    for (let i = 0; i < 5; i++) limiter.recordFailure('vitima@x:1.1.1.1', now);
    for (let i = 0; i < 10_050; i++) limiter.recordFailure(`flood${i}@x:2.2.2.2`, now);
    expect(limiter.check('nova@x:3.3.3.3', now)).toBe(false);
    expect(limiter.check('vitima@x:1.1.1.1', now)).toBe(false);
  });
});
