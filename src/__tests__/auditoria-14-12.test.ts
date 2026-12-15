/**
 * Regressões da auditoria quíntupla de 14/12/2026 (A69, um teste por achado):
 * compose/config fail-closed, NODE_ENV, token hash+expiração/revogação,
 * lembretes idempotentes, PORT/HTTPS, valor x banco, telefone, CSV.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import type { FastifyInstance } from 'fastify';
import { loadConfig, type AppConfig } from '../config.js';
import { clienteSchema, cobrancaSchema } from '../schemas.js';
import {
  MAX_TENTATIVAS_LEMBRETE, MemoryStore, hashPortalToken, newPortalToken,
} from '../store.js';
import { reminderSchedule } from '../services/billing.js';
import { runReminderSweep } from '../jobs/reminderJob.js';
import { buildApp } from '../server.js';
import { LogProvider, type WhatsAppProvider } from '../services/whatsapp/provider.js';

const ENV_KEYS = [
  'NODE_ENV', 'PORT', 'PUBLIC_PORTAL_URL', 'DATABASE_URL', 'ADMIN_PASSWORD_HASH',
  'PIX_KEY', 'PIX_RECEIVER_NAME', 'PIX_CITY', 'WHATSAPP_PROVIDER',
];
const envOriginal = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (envOriginal[k] === undefined) delete process.env[k];
    else process.env[k] = envOriginal[k];
  }
});

function envProducaoValida() {
  process.env.NODE_ENV = 'production';
  process.env.ADMIN_PASSWORD_HASH = '$argon2id$hash-de-teste';
  process.env.PIX_KEY = 'mei@email.com';
  process.env.PIX_RECEIVER_NAME = 'MEI Teste';
  process.env.PIX_CITY = 'Belo Horizonte';
  process.env.DATABASE_URL = 'postgres://' + 'cobra' + ':' + 'cobra' + '@localhost:5432/cobra';
  process.env.PUBLIC_PORTAL_URL = 'https://cobranca.exemplo.com';
  process.env.WHATSAPP_PROVIDER = 'baileys';
  delete process.env.PORT;
}

describe('config fail-closed (14/12)', () => {
  it('sem NODE_ENV o padrão é production (não development)', () => {
    envProducaoValida();
    delete process.env.NODE_ENV;
    expect(loadConfig().nodeEnv).toBe('production');
    delete process.env.ADMIN_PASSWORD_HASH;
    expect(() => loadConfig()).toThrow(/ADMIN_PASSWORD_HASH/);
  });

  it('NODE_ENV desconhecido aborta; development só explícito', () => {
    envProducaoValida();
    process.env.NODE_ENV = 'prodution'; // typo
    expect(() => loadConfig()).toThrow(/NODE_ENV desconhecido/);
    process.env.NODE_ENV = 'development';
    delete process.env.ADMIN_PASSWORD_HASH;
    process.env.PUBLIC_PORTAL_URL = 'http://localhost:3000';
    process.env.WHATSAPP_PROVIDER = 'log';
    expect(loadConfig().nodeEnv).toBe('development');
  });

  it('PORT inválida/fora da faixa aborta', () => {
    envProducaoValida();
    process.env.PORT = 'abc';
    expect(() => loadConfig()).toThrow(/PORT inválida/);
    process.env.PORT = '70000';
    expect(() => loadConfig()).toThrow(/PORT fora da faixa/);
    process.env.PORT = '8080';
    expect(loadConfig().port).toBe(8080);
  });

  it('PUBLIC_PORTAL_URL HTTP em produção aborta; log em produção aborta', () => {
    envProducaoValida();
    process.env.PUBLIC_PORTAL_URL = 'http://cobranca.exemplo.com';
    expect(() => loadConfig()).toThrow(/HTTPS/);
    process.env.PUBLIC_PORTAL_URL = 'https://cobranca.exemplo.com';
    process.env.WHATSAPP_PROVIDER = 'log';
    expect(() => loadConfig()).toThrow(/log/);
  });
});

describe('schemas alinhados (14/12)', () => {
  it('valor no teto do INTEGER passa; acima é recusado na API', () => {
    const base = {
      clienteId: randomUUID(), descricao: 'X', vencimento: '2026-12-10',
      frequencia: 'avulsa' as const,
    };
    expect(cobrancaSchema.safeParse({ ...base, amountCents: 2_147_483_647 }).success).toBe(true);
    expect(cobrancaSchema.safeParse({ ...base, amountCents: 2_147_483_648 }).success).toBe(false);
  });

  it('telefone validado e normalizado no cadastro com a regra do provedor', () => {
    const ok = clienteSchema.parse({ nome: 'João', whatsapp: '(31) 99999-9999' });
    expect(ok.whatsapp).toBe('5531999999999');
    for (const invalido of ['123', '20999999999', '4411999999999', 'abcdefghij']) {
      expect(
        clienteSchema.safeParse({ nome: 'João', whatsapp: invalido }).success,
        invalido,
      ).toBe(false);
    }
  });
});

async function seed(store: MemoryStore, vencimento = '2026-12-06') {
  const cliente = await store.createCliente({ nome: 'João', whatsapp: '5531999999999' });
  const token = newPortalToken();
  const cobranca = await store.createCobranca({
    clienteId: cliente.id, descricao: 'Mensalidade', amountCents: 9990,
    vencimento, frequencia: 'mensal', status: 'a_receber',
    brcode: '000201', portalToken: token,
  });
  await store.scheduleReminders(cobranca.id, reminderSchedule(vencimento));
  return { cliente, cobranca, token };
}

describe('token do portal: hash, expiração, revogação (14/12)', () => {
  it('guarda só o hash; link válido abre, rotacionado mata o anterior', async () => {
    const store = new MemoryStore();
    const { cobranca, token } = await seed(store);
    expect(cobranca.portalTokenHash).toBe(hashPortalToken(token));
    expect(JSON.stringify(cobranca)).not.toContain(token);
    expect((await store.getCobrancaByToken(token))?.id).toBe(cobranca.id);

    const novo = await store.rotatePortalToken(cobranca.id);
    expect(novo).toBeTruthy();
    expect(await store.getCobrancaByToken(token)).toBeNull();
    expect((await store.getCobrancaByToken(novo!))?.id).toBe(cobranca.id);

    await store.revokePortalToken(cobranca.id);
    expect(await store.getCobrancaByToken(novo!)).toBeNull();
  });

  it('token expirado não abre o portal', async () => {
    const store = new MemoryStore();
    const { cobranca, token } = await seed(store);
    cobranca.portalTokenExpiresAt = new Date(Date.now() - 1000).toISOString();
    store.cobrancas.set(cobranca.id, cobranca);
    expect(await store.getCobrancaByToken(token)).toBeNull();
  });
});

class FakeProvider implements WhatsAppProvider {
  readonly kind = 'fake';
  sent: { to: string; text: string }[] = [];
  fail = false;
  async send(to: string, text: string): Promise<void> {
    if (this.fail) throw new Error('provedor fora do ar (simulado)');
    this.sent.push({ to, text });
  }
}

describe('lembretes idempotentes (14/12)', () => {
  it('claim atômico: dois sweeps simultâneos não duplicam', async () => {
    const store = new MemoryStore();
    await seed(store);
    const provider = new FakeProvider();
    const now = new Date('2026-12-06T11:00:00.000Z');
    const [a, b] = await Promise.all([
      runReminderSweep(store, provider, now, 'https://x.exemplo.com'),
      runReminderSweep(store, provider, now, 'https://x.exemplo.com'),
    ]);
    expect(a.sent + b.sent).toBe(2);
    expect(provider.sent).toHaveLength(2);
  });

  it('pulado tem status próprio, nunca enviado', async () => {
    const store = new MemoryStore();
    const { cobranca } = await seed(store);
    await store.updateCobranca(cobranca.id, { status: 'recebida' });
    const provider = new FakeProvider();
    const r = await runReminderSweep(
      store, provider, new Date('2026-12-06T11:00:00.000Z'), 'https://x.exemplo.com',
    );
    expect(r.skipped).toBe(2);
    const status = [...store.lembretes.values()].map((l) => l.status);
    expect(status).not.toContain('enviado');
    expect(status.filter((s) => s === 'pulado')).toHaveLength(2);
  });

  it('falha respeita backoff e teto de tentativas', async () => {
    const store = new MemoryStore();
    await seed(store);
    const provider = new FakeProvider();
    provider.fail = true;
    const t0 = new Date('2026-12-06T11:00:00.000Z');
    await runReminderSweep(store, provider, t0, 'https://x.exemplo.com');
    // Mesmo instante: backoff impede retry imediato.
    const imediato = await runReminderSweep(store, provider, t0, 'https://x.exemplo.com');
    expect(imediato.failed).toBe(0);
    // Avança além de qualquer backoff até bater o teto.
    for (let i = 0; i < MAX_TENTATIVAS_LEMBRETE + 2; i += 1) {
      await runReminderSweep(
        store, provider, new Date(t0.getTime() + (i + 2) * 86_400_000),
        'https://x.exemplo.com',
      );
    }
    const devidos = [...store.lembretes.values()].filter((l) => l.attempts > 0);
    for (const l of devidos) {
      expect(l.attempts).toBeLessThanOrEqual(MAX_TENTATIVAS_LEMBRETE);
      if (l.attempts === MAX_TENTATIVAS_LEMBRETE) expect(l.nextAttemptAt).toBeNull();
    }
  });

  it('link do lembrete é rotacionado (anterior morre)', async () => {
    const store = new MemoryStore();
    const { token } = await seed(store);
    const provider = new FakeProvider();
    await runReminderSweep(
      store, provider, new Date('2026-12-03T11:00:00.000Z'), 'https://x.exemplo.com',
    );
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]!.text).not.toContain(token);
    expect(await store.getCobrancaByToken(token)).toBeNull();
  });
});

describe('CSV e rotação pela API (14/12)', () => {
  let app: FastifyInstance;
  let store: MemoryStore;
  let headers: Record<string, string>;

  beforeAll(async () => {
    const senha = `teste-${randomUUID()}`;
    const config: AppConfig = {
      port: 3000, nodeEnv: 'test', publicPortalUrl: 'http://localhost:3000',
      databaseUrl: '', adminEmail: 'admin@cobra-pix.local',
      adminPasswordHash: await argon2.hash(senha), pixKey: 'mei@email.com',
      pixReceiverName: 'MEI Teste', pixCity: 'Belo Horizonte',
      whatsappProvider: 'log', whatsappCloudToken: '', whatsappPhoneNumberId: '',
      baileysAuthDir: './data/test-auth',
    };
    store = new MemoryStore();
    app = await buildApp({ config, store, whatsapp: new LogProvider() });
    const login = await app.inject({
      method: 'POST', url: '/v1/auth/login',
      payload: { email: 'admin@cobra-pix.local', password: senha },
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;
    headers = { cookie, 'x-csrf-token': (login.json() as { csrfToken: string }).csrfToken };
  });

  it('CSV truncado avisa no arquivo e no header', async () => {
    const cliente = await store.createCliente({ nome: 'João', whatsapp: '5531999999999' });
    for (let i = 0; i < 10_001; i += 1) {
      await store.createCobranca({
        clienteId: cliente.id, descricao: `C${i}`, amountCents: 100,
        vencimento: '2026-12-10', frequencia: 'avulsa', status: 'a_receber',
        brcode: '000201', portalToken: newPortalToken(),
      });
    }
    const res = await app.inject({ method: 'GET', url: '/v1/cobrancas.csv', headers });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-export-truncated']).toBe('true');
    expect(res.headers['content-disposition']).toContain('cobrancas.csv');
    expect(res.body).toContain('AVISO: exportação truncada');
  });

  it('listagem não expõe hash; rotação devolve link novo uma vez', async () => {
    const lista = await app.inject({ method: 'GET', url: '/v1/cobrancas?limit=1', headers });
    const item = (lista.json() as Record<string, unknown>[])[0]!;
    expect(item).not.toHaveProperty('portalTokenHash');
    expect(item).not.toHaveProperty('portalToken');
    const rot = await app.inject({
      method: 'POST', url: `/v1/cobrancas/${item.id as string}/portal-token`,
      headers, payload: {},
    });
    expect(rot.statusCode).toBe(200);
    const { portalToken } = rot.json() as { portalToken: string };
    const portal = await app.inject({ method: 'GET', url: `/p/${portalToken}` });
    expect(portal.statusCode).toBe(200);
    const rev = await app.inject({
      method: 'DELETE', url: `/v1/cobrancas/${item.id as string}/portal-token`, headers,
    });
    expect(rev.statusCode).toBe(200);
    const depois = await app.inject({ method: 'GET', url: `/p/${portalToken}` });
    expect(depois.statusCode).toBe(404);
  });
});
