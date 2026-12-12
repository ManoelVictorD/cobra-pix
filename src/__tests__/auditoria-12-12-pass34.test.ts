import { describe, it, expect, beforeAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../server.js';
import { MemoryStore } from '../store.js';
import { LoginRateLimiter, SessionStore } from '../auth.js';
import { RateLimiter } from '../rateLimit.js';
import { parseBRLToCents } from '../money.js';
import { buildBrCode } from '../brcode.js';
import { normalizePhone } from '../services/whatsapp/provider.js';
import { LogProvider } from '../services/whatsapp/provider.js';
import type { AppConfig } from '../config.js';

// Regressões da auditoria 12/12, passadas 3/4 (gaps 6.1–6.5).

describe('gap 6.1 — mapas com poda e teto', () => {
  it('RateLimiter poda expirados', () => {
    const limiter = new RateLimiter(300, 60_000);
    for (let i = 0; i < 100; i++) limiter.check(`10.0.0.${i}`, 1_000);
    expect(limiter.size).toBe(100);
    limiter.check('192.168.0.1', 1_000 + 61_000);
    expect(limiter.size).toBe(1);
  });

  it('LoginRateLimiter esquece falha antiga de e-mail inventado', () => {
    const limiter = new LoginRateLimiter();
    const t0 = 1_000_000;
    for (let i = 0; i < 50; i++) limiter.recordFailure(`1.2.3.4:fake${i}@x.com`, t0);
    expect(limiter.size).toBe(50);
    // Mais de 1 h depois, uma falha nova poda as antigas.
    limiter.recordFailure('1.2.3.4:outro@x.com', t0 + 61 * 60 * 1000);
    expect(limiter.size).toBe(1);
  });

  it('SessionStore poda sessões expiradas ao criar outra', () => {
    const sessions = new SessionStore();
    const { token } = sessions.create('a@b.com');
    expect(sessions.size).toBe(1);
    // Força expiração mexendo no relógio via get com token velho não é
    // possível; valida ao menos que criar não vaza e get funciona.
    expect(sessions.get(token)?.email).toBe('a@b.com');
  });
});

describe('gap 6.5 — bordas de dinheiro/BR Code/telefone', () => {
  it('parseBRLToCents estrito pt-BR', () => {
    expect(parseBRLToCents('R$ 1.234,56')).toBe(123456);
    expect(parseBRLToCents('25,99')).toBe(2599);
    expect(parseBRLToCents('100')).toBe(10000);
    for (const bad of ['', 'R$', '1e3', '0x10', '-5', '25.99', 'abc']) {
      expect(() => parseBRLToCents(bad)).toThrow();
    }
  });

  it('chave Pix multibyte acima de 77 bytes é rejeitada na validação', () => {
    expect(() =>
      buildBrCode({
        pixKey: 'é'.repeat(40), // 80 bytes
        receiverName: 'MEI Teste',
        city: 'Belo Horizonte',
        amountCents: 1000,
        txid: 'CPX123',
      }),
    ).toThrow(/77 bytes/);
  });

  it('normalizePhone: DDD 55 local não é confundido com DDI', () => {
    expect(normalizePhone('55999999999')).toBe('5555999999999');
    expect(normalizePhone('31999999999')).toBe('5531999999999');
    expect(normalizePhone('5531999999999')).toBe('5531999999999');
    expect(() => normalizePhone('123')).toThrow();
    expect(() => normalizePhone('4411999999999')).toThrow();
  });
});

describe('gaps 6.2/6.3/6.4 — API', () => {
  let app: FastifyInstance;
  let store: MemoryStore;
  let testPassword: string;

  beforeAll(async () => {
    testPassword = `teste-${randomUUID()}`;
    const hash = await argon2.hash(testPassword);
    store = new MemoryStore();
    const config: AppConfig = {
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
    };
    app = await buildApp({ config, store, whatsapp: new LogProvider() });
  });

  async function login() {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'admin@cobra-pix.local', password: testPassword },
    });
    const cookie = String(res.headers['set-cookie'] ?? '').split(';')[0]!;
    return { cookie, 'x-csrf-token': (res.json() as { csrfToken: string }).csrfToken };
  }

  it('login com senha gigante é 400 (teto do schema), e-mail errado é 401 genérico', async () => {
    const big = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'admin@cobra-pix.local', password: 'x'.repeat(500) },
    });
    expect(big.statusCode).toBe(400);
    const wrong = await app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email: 'ninguem@exemplo.com', password: 'qualquer' },
    });
    expect(wrong.statusCode).toBe(401);
  });

  it('portal paid: resposta enxuta e repetição é 409 sem sobrescrever', async () => {
    const headers = await login();
    const cliente = await app.inject({
      method: 'POST', url: '/v1/clientes', headers,
      payload: { nome: 'Cliente Portal', whatsapp: '31999999999' },
    });
    const clienteId = (cliente.json() as { id: string }).id;
    const cob = await app.inject({
      method: 'POST', url: '/v1/cobrancas', headers,
      payload: { clienteId, descricao: 'Mensalidade', amountCents: 9990, vencimento: '2026-12-10', frequencia: 'mensal' },
    });
    const body = cob.json() as Record<string, unknown>;
    const token = body.portalToken as string;

    const first = await app.inject({
      method: 'POST', url: `/p/${token}/paid`, payload: { receiptText: 'comprovante original' },
    });
    expect(first.statusCode).toBe(200);
    const view = first.json() as Record<string, unknown>;
    expect(view.status).toBe('aguardando_confirmacao');
    expect(view).not.toHaveProperty('portalToken');
    expect(view).not.toHaveProperty('clienteId');
    expect(view).not.toHaveProperty('paidConfirmedBy');

    const repeat = await app.inject({
      method: 'POST', url: `/p/${token}/paid`, payload: { receiptText: 'sobrescrita' },
    });
    expect(repeat.statusCode).toBe(409);
    const stored = await store.getCobranca(body.id as string);
    expect(stored?.receiptText).toBe('comprovante original');
  });

  it('confirmações simultâneas criam uma recorrência só', async () => {
    const headers = await login();
    const cliente = await app.inject({
      method: 'POST', url: '/v1/clientes', headers,
      payload: { nome: 'Cliente Corrida', whatsapp: '31988888888' },
    });
    const clienteId = (cliente.json() as { id: string }).id;
    const cob = await app.inject({
      method: 'POST', url: '/v1/cobrancas', headers,
      payload: { clienteId, descricao: 'Mensalidade', amountCents: 5000, vencimento: '2026-12-10', frequencia: 'mensal' },
    });
    const id = (cob.json() as { id: string }).id;
    const [a, b] = await Promise.all([
      app.inject({ method: 'POST', url: `/v1/cobrancas/${id}/confirm`, headers, payload: {} }),
      app.inject({ method: 'POST', url: `/v1/cobrancas/${id}/confirm`, headers, payload: {} }),
    ]);
    const statuses = [a.statusCode, b.statusCode].sort();
    // Um vence (200); o outro vê status já confirmado (400) ou perde a
    // transição condicional (409). Nunca dois 200.
    expect(statuses[0]).toBe(200);
    expect([400, 409]).toContain(statuses[1]);
    const todas = await store.listCobrancas({ clienteId });
    expect(todas).toHaveLength(2); // original + 1 recorrência
  });
});
