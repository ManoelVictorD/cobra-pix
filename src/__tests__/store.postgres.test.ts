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

  it('idempotência atômica: mesma chave+corpo devolve a original; corpo diferente é conflito (Postgres)', async () => {
    const cliente = await store.createCliente({ nome: 'Idem PG', whatsapp: '31977777777' });
    const input = {
      data: {
        clienteId: cliente.id,
        descricao: 'Teste idempotência',
        amountCents: 1000,
        vencimento: '2026-12-06',
        frequencia: 'avulsa' as const,
        status: 'a_receber' as const,
        brcode: '000201010212...',
        portalToken: 'token-idem-1234567890abcdef',
      },
      reminders: reminderSchedule('2026-12-06'),
      eventoPayload: { clienteId: cliente.id },
      idempotency: { key: 'chave-pg-1', bodyHash: 'hash-corpo-1' },
    };
    const first = await store.createChargeAtomic(input);
    expect(first.kind).toBe('created');
    const replay = await store.createChargeAtomic(input);
    expect(replay.kind).toBe('replay');
    if (first.kind !== 'conflict' && replay.kind !== 'conflict') {
      expect(replay.cobranca.id).toBe(first.cobranca.id);
    }
    const conflict = await store.createChargeAtomic({
      ...input,
      data: { ...input.data, portalToken: 'token-idem-abcdef1234567890' },
      idempotency: { key: 'chave-pg-1', bodyHash: 'hash-corpo-2' },
    });
    expect(conflict.kind).toBe('conflict');
  });

  it('confirmação atômica: segunda confirmação não cria recorrência duplicada (Postgres)', async () => {
    const cliente = await store.createCliente({ nome: 'Confirm PG', whatsapp: '31966666666' });
    const cobranca = await store.createCobranca({
      clienteId: cliente.id,
      descricao: 'Mensalidade PG',
      amountCents: 5000,
      vencimento: '2026-12-06',
      frequencia: 'mensal',
      status: 'aguardando_confirmacao',
      brcode: '000201010212...',
      portalToken: 'token-confirm-1234567890ab',
    });
    const confirmInput = {
      id: cobranca.id,
      paidAt: new Date().toISOString(),
      confirmedBy: 'admin@cobra-pix.local',
      amountCents: 5000,
      next: {
        data: {
          clienteId: cliente.id,
          descricao: 'Mensalidade PG',
          amountCents: 5000,
          vencimento: '2027-01-06',
          frequencia: 'mensal' as const,
          status: 'a_receber' as const,
          brcode: '000201010212...',
          portalToken: 'token-confirm-abcdef123456',
        },
        reminders: reminderSchedule('2027-01-06'),
      },
    };
    const first = await store.confirmChargeAtomic(confirmInput);
    expect(first?.confirmed.status).toBe('recebida');
    expect(first?.next?.vencimento).toBe('2027-01-06');
    const second = await store.confirmChargeAtomic(confirmInput);
    expect(second).toBeNull();
    const todas = await store.listCobrancas({ clienteId: cliente.id });
    expect(todas).toHaveLength(2);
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
    // Ciclo novo (14/12): só quem fez o claim atômico finaliza o lembrete.
    // Marcar 'enviado' direto no 'pendente' (sem claim) é no-op intencional —
    // é a trava que impede outra instância de finalizar sem reivindicar.
    await store.markReminderSent(mine[0]!.id);
    const dueSemClaim = await store.listDueReminders('2026-12-06T11:00:00.000Z');
    expect(dueSemClaim.filter((l) => l.cobrancaId === cobranca.id)).toHaveLength(2);
    // Fluxo real do cron (reminderJob): claim -> envio -> markReminderSent.
    const claimed = await store.claimReminder(mine[0]!.id, '2026-12-06T11:00:00.000Z');
    expect(claimed).not.toBeNull();
    expect(claimed!.status).toBe('enviando');
    expect(claimed!.attempts).toBe(1);
    // Lease ativo: um segundo claim no mesmo instante perde a corrida.
    expect(await store.claimReminder(mine[0]!.id, '2026-12-06T11:00:00.000Z')).toBeNull();
    await store.markReminderSent(mine[0]!.id);
    const dueAfter = await store.listDueReminders('2026-12-06T11:00:00.000Z');
    const restantes = dueAfter.filter((l) => l.cobrancaId === cobranca.id);
    expect(restantes).toHaveLength(1);
    expect(restantes[0]!.id).toBe(mine[1]!.id);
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
