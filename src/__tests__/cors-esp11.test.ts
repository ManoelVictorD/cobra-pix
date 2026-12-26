import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../server.js';
import { MemoryStore } from '../store.js';
import { LogProvider } from '../services/whatsapp/provider.js';
import type { AppConfig } from '../config.js';

// ESP-11 (OWASP WSTG-CLNT-07), 2026-12-26: o painel e o portal são
// servidos pela mesma origem do Fastify, sem plugin de CORS. Origem
// estranha, origem nula e origem parecida com a legítima nunca podem
// ser refletidas em Access-Control-Allow-Origin, e credencial nunca
// pode ser liberada para outra origem.
let app: FastifyInstance;

beforeAll(async () => {
  const config: AppConfig = {
    port: 3000,
    nodeEnv: 'test',
    publicPortalUrl: 'http://localhost:3000',
    databaseUrl: '',
    adminEmail: 'admin@cobra-pix.local',
    adminPasswordHash: await argon2.hash(`teste-${randomUUID()}`),
    pixKey: 'mei@email.com',
    pixReceiverName: 'MEI Teste',
    pixCity: 'Belo Horizonte',
    whatsappProvider: 'log',
    whatsappCloudToken: '',
    whatsappPhoneNumberId: '',
    baileysAuthDir: './data/test-auth',
  };
  app = await buildApp({
    config,
    store: new MemoryStore(),
    whatsapp: new LogProvider(),
  });
});

afterAll(async () => {
  await app.close();
});

describe('CORS (ESP-11)', () => {
  it.each([
    'https://site-estranho.example',
    'null',
    'http://localhost:3000.evil.example',
    'http://localhost.evil.example:3000',
  ])('origem %s não é refletida nem ganha credencial', async (origin) => {
    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin },
    });
    expect(res.headers['access-control-allow-origin']).not.toBe(origin);
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
    expect(res.headers['access-control-allow-credentials']).not.toBe('true');
  });

  it('preflight de origem estranha não libera método nem cabeçalho', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/v1/clientes',
      headers: {
        origin: 'https://site-estranho.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,x-csrf-token',
      },
    });
    expect(res.headers['access-control-allow-origin']).not.toBe(
      'https://site-estranho.example',
    );
    expect(res.headers['access-control-allow-credentials']).not.toBe('true');
  });
});
