/**
 * Testes de integração com Postgres real.
 * Rodam no CI (service Postgres + TEST_DATABASE_URL). Localmente, sem
 * TEST_DATABASE_URL, são pulados — os testes de API usam MemoryStore.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Pool } from 'pg';
import { PostgresStore, runMigrations } from '../db.js';
import { reminderSchedule } from '../services/billing.js';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
const enabled = Boolean(DATABASE_URL);

describe.skipIf(!enabled)('PostgresStore (integração)', () => {
  let pool: Pool;
  let store: PostgresStore;

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    await pool.query('DROP TABLE IF EXISTS idempotency_keys, eventos, lembretes, cobrancas, clientes, tenants CASCADE');
    await runMigrations(pool);
    store = new PostgresStore(pool);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('migrações sobem e as tabelas existem', async () => {
    const { rows } = await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('clientes', 'cobrancas', 'lembretes', 'eventos', 'idempotency_keys')`,
    );
    expect(rows.map((r) => r.table_name).sort()).toEqual(['clientes', 'cobrancas', 'eventos', 'idempotency_keys', 'lembretes']);
  });

  it('idempotência: mesma chave devolve a cobrança original (Postgres)', async () => {
    const cliente = await store.createCliente({ nome: 'Idem PG', whatsapp: '31977777777' });
    const cobranca = await store.createCobranca({
      clienteId: cliente.id,
      descricao: 'Teste idempotência',
      amountCents: 1000,
      vencimento: '2026-12-06',
      frequencia: 'avulsa',
      status: 'a_receber',
      brcode: '000201010212...',
      portalToken: 'token-idem-1234567890abcdef',
    });
    await store.saveIdempotencyResponse('chave-pg-1', cobranca);
    const replay = await store.getIdempotencyResponse('chave-pg-1');
    expect(replay?.id).toBe(cobranca.id);
    expect(replay?.descricao).toBe('Teste idempotência');
    // Segunda gravação com outra cobrança não sobrescreve a original.
    const outra = await store.createCobranca({
      clienteId: cliente.id,
      descricao: 'Outra cobrança',
      amountCents: 2000,
      vencimento: '2026-12-06',
      frequencia: 'avulsa',
      status: 'a_receber',
      brcode: '000201010212...',
      portalToken: 'token-idem-abcdef1234567890',
    });
    await store.saveIdempotencyResponse('chave-pg-1', outra);
    const replay2 = await store.getIdempotencyResponse('chave-pg-1');
    expect(replay2?.id).toBe(cobranca.id);
    expect(await store.getIdempotencyResponse('chave-inexistente')).toBeNull();
  });

  it('cobrança -> lembretes agendados (4) -> cron encontra os devidos', async () => {
    const cliente = await store.createCliente({ nome: 'Maria PG', whatsapp: '31988888888' });
    const cobranca = await store.createCobranca({
      clienteId: cliente.id,
      descricao: 'Teste integração',
      amountCents: 5000,
      vencimento: '2026-12-06',
      frequencia: 'avulsa',
      status: 'a_receber',
      brcode: '000201010212...',
      portalToken: 'token-pg-1234567890abcdef',
    });
    const created = await store.scheduleReminders(cobranca.id, reminderSchedule('2026-12-06'));
    expect(created).toHaveLength(4);
    // Segunda agenda não duplica (constraint UNIQUE).
    const again = await store.scheduleReminders(cobranca.id, reminderSchedule('2026-12-06'));
    expect(again).toHaveLength(0);

    const due = await store.listDueReminders('2026-12-06T11:00:00.000Z');
    const mine = due.filter((l) => l.cobrancaId === cobranca.id);
    expect(mine).toHaveLength(2); // antes3d + vencimento
    await store.markReminderSent(mine[0]!.id);
    const dueAfter = await store.listDueReminders('2026-12-06T11:00:00.000Z');
    expect(dueAfter.filter((l) => l.cobrancaId === cobranca.id)).toHaveLength(1);
  });

  it('refreshOverdue marca vencidas como atrasadas', async () => {
    const cliente = await store.createCliente({ nome: 'Atrasado PG', whatsapp: '31977777777' });
    await store.createCobranca({
      clienteId: cliente.id,
      descricao: 'Vencida',
      amountCents: 1000,
      vencimento: '2026-12-01',
      frequencia: 'avulsa',
      status: 'a_receber',
      brcode: '000201010212...',
      portalToken: 'token-pg-atrasada-12345',
    });
    const count = await store.refreshOverdue('2026-12-06');
    expect(count).toBeGreaterThanOrEqual(1);
    const list = await store.listCobrancas({ status: 'atrasada' });
    expect(list.some((c) => c.descricao === 'Vencida')).toBe(true);
  });

  it('dashboard soma por status', async () => {
    const summary = await store.dashboardSummary(new Date('2026-12-06T11:00:00.000Z').toISOString());
    expect(summary.aReceberCount).toBeGreaterThanOrEqual(1);
    expect(summary.atrasadoCount).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(summary.byMonth)).toBe(true);
  });

  it('excluir cliente apaga as cobranças (cascata)', async () => {
    const cliente = await store.createCliente({ nome: 'Cascata PG', whatsapp: '31966666666' });
    const cobranca = await store.createCobranca({
      clienteId: cliente.id,
      descricao: 'Para apagar',
      amountCents: 100,
      vencimento: '2026-12-20',
      frequencia: 'avulsa',
      status: 'a_receber',
      brcode: '000201010212...',
      portalToken: 'token-pg-cascata-1234',
    });
    await store.deleteCliente(cliente.id);
    expect(await store.getCobranca(cobranca.id)).toBeNull();
  });
});
