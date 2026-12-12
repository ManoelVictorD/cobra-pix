/**
 * Postgres 16 — Pool + migrações + implementação do Store.
 * Todas as consultas usam prepared statements (nunca concatenação de SQL).
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import type {
  ChargeStatus, Cliente, Cobranca, ConfirmChargeAtomicInput, CreateChargeAtomicInput,
  CreateChargeAtomicResult, DashboardSummary, Evento, Lembrete, Store,
} from './store.js';

export const MIGRATION_001 = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations', '001_init.sql'),
  'utf8',
);

export const MIGRATION_002 = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations', '002_idempotency.sql'),
  'utf8',
);

export const MIGRATION_003 = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations', '003_idempotency_body_hash.sql'),
  'utf8',
);

export async function runMigrations(pool: Pool): Promise<void> {
  await pool.query(MIGRATION_001);
  await pool.query(MIGRATION_002);
  await pool.query(MIGRATION_003);
}

type CobrancaRow = {
  id: string;
  cliente_id: string;
  descricao: string;
  amount_cents: number;
  vencimento: Date;
  frequencia: string;
  status: string;
  brcode: string;
  portal_token: string;
  paid_at: Date | null;
  paid_confirmed_by: string | null;
  receipt_text: string | null;
  claimed_at: Date | null;
  created_at: Date;
};

function toISODate(d: Date | string): string {
  return new Date(d).toISOString().slice(0, 10);
}

function toISO(d: Date | null): string | null {
  return d ? new Date(d).toISOString() : null;
}

function mapCobranca(row: CobrancaRow): Cobranca {
  return {
    id: row.id,
    clienteId: row.cliente_id,
    descricao: row.descricao,
    amountCents: row.amount_cents,
    vencimento: toISODate(row.vencimento),
    frequencia: row.frequencia as Cobranca['frequencia'],
    status: row.status as ChargeStatus,
    brcode: row.brcode,
    portalToken: row.portal_token,
    paidAt: toISO(row.paid_at),
    paidConfirmedBy: row.paid_confirmed_by,
    receiptText: row.receipt_text,
    claimedAt: toISO(row.claimed_at),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export class PostgresStore implements Store {
  constructor(private pool: Pool) {}

  async createCliente(data: { nome: string; whatsapp: string; email?: string | null }): Promise<Cliente> {
    const { rows } = await this.pool.query(
      'INSERT INTO clientes (nome, whatsapp, email) VALUES ($1, $2, $3) RETURNING id, nome, whatsapp, email, created_at',
      [data.nome, data.whatsapp, data.email ?? null],
    );
    const r = rows[0];
    return { id: r.id, nome: r.nome, whatsapp: r.whatsapp, email: r.email, createdAt: new Date(r.created_at).toISOString() };
  }

  async listClientes(limit = 1000, offset = 0): Promise<Cliente[]> {
    const { rows } = await this.pool.query(
      'SELECT id, nome, whatsapp, email, created_at FROM clientes ORDER BY nome LIMIT $1 OFFSET $2',
      [limit, offset],
    );
    return rows.map((r) => ({ id: r.id, nome: r.nome, whatsapp: r.whatsapp, email: r.email, createdAt: new Date(r.created_at).toISOString() }));
  }

  async getCliente(id: string): Promise<Cliente | null> {
    const { rows } = await this.pool.query(
      'SELECT id, nome, whatsapp, email, created_at FROM clientes WHERE id = $1', [id],
    );
    if (!rows[0]) return null;
    const r = rows[0];
    return { id: r.id, nome: r.nome, whatsapp: r.whatsapp, email: r.email, createdAt: new Date(r.created_at).toISOString() };
  }

  async updateCliente(id: string, data: { nome: string; whatsapp: string; email?: string | null }): Promise<Cliente | null> {
    const { rows } = await this.pool.query(
      'UPDATE clientes SET nome = $2, whatsapp = $3, email = $4 WHERE id = $1 RETURNING id, nome, whatsapp, email, created_at',
      [id, data.nome, data.whatsapp, data.email ?? null],
    );
    if (!rows[0]) return null;
    const r = rows[0];
    return { id: r.id, nome: r.nome, whatsapp: r.whatsapp, email: r.email, createdAt: new Date(r.created_at).toISOString() };
  }

  async deleteCliente(id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query('DELETE FROM clientes WHERE id = $1', [id]);
    return (rowCount ?? 0) > 0;
  }

  async createCobranca(data: Omit<Cobranca, 'id' | 'createdAt'>): Promise<Cobranca> {
    const { rows } = await this.pool.query(
      `INSERT INTO cobrancas (cliente_id, descricao, amount_cents, vencimento, frequencia, status, brcode, portal_token, paid_at, paid_confirmed_by, receipt_text, claimed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [data.clienteId, data.descricao, data.amountCents, data.vencimento, data.frequencia,
       data.status, data.brcode, data.portalToken, data.paidAt ?? null, data.paidConfirmedBy ?? null,
       data.receiptText ?? null, data.claimedAt ?? null],
    );
    return mapCobranca(rows[0]);
  }

  async getCobranca(id: string): Promise<Cobranca | null> {
    const { rows } = await this.pool.query('SELECT * FROM cobrancas WHERE id = $1', [id]);
    return rows[0] ? mapCobranca(rows[0]) : null;
  }

  async getCobrancaByToken(token: string): Promise<Cobranca | null> {
    const { rows } = await this.pool.query('SELECT * FROM cobrancas WHERE portal_token = $1', [token]);
    return rows[0] ? mapCobranca(rows[0]) : null;
  }

  async listCobrancas(filter: { status?: ChargeStatus; clienteId?: string; mes?: string; limit?: number; offset?: number } = {}): Promise<Cobranca[]> {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filter.status) { params.push(filter.status); conditions.push(`status = $${params.length}`); }
    if (filter.clienteId) { params.push(filter.clienteId); conditions.push(`cliente_id = $${params.length}`); }
    if (filter.mes) { params.push(`${filter.mes}%`); conditions.push(`vencimento::text LIKE $${params.length}`); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(filter.limit ?? 1000, filter.offset ?? 0);
    const { rows } = await this.pool.query(
      `SELECT * FROM cobrancas ${where} ORDER BY vencimento LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return rows.map(mapCobranca);
  }

  async updateCobranca(id: string, patch: Partial<Pick<Cobranca, 'status' | 'paidAt' | 'paidConfirmedBy' | 'receiptText' | 'claimedAt'>>): Promise<Cobranca | null> {
    const sets: string[] = [];
    const params: unknown[] = [id];
    const push = (col: string, value: unknown) => { params.push(value); sets.push(`${col} = $${params.length}`); };
    if (patch.status !== undefined) push('status', patch.status);
    if (patch.paidAt !== undefined) push('paid_at', patch.paidAt);
    if (patch.paidConfirmedBy !== undefined) push('paid_confirmed_by', patch.paidConfirmedBy);
    if (patch.receiptText !== undefined) push('receipt_text', patch.receiptText);
    if (patch.claimedAt !== undefined) push('claimed_at', patch.claimedAt);
    if (!sets.length) return this.getCobranca(id);
    const { rows } = await this.pool.query(
      `UPDATE cobrancas SET ${sets.join(', ')} WHERE id = $1 RETURNING *`, params,
    );
    return rows[0] ? mapCobranca(rows[0]) : null;
  }

  async transitionCobranca(
    id: string,
    from: ChargeStatus[],
    patch: Partial<Pick<Cobranca, 'status' | 'paidAt' | 'paidConfirmedBy' | 'receiptText' | 'claimedAt'>>,
  ): Promise<Cobranca | null> {
    const sets: string[] = [];
    const params: unknown[] = [id, from];
    const push = (col: string, value: unknown) => { params.push(value); sets.push(`${col} = $${params.length}`); };
    if (patch.status !== undefined) push('status', patch.status);
    if (patch.paidAt !== undefined) push('paid_at', patch.paidAt);
    if (patch.paidConfirmedBy !== undefined) push('paid_confirmed_by', patch.paidConfirmedBy);
    if (patch.receiptText !== undefined) push('receipt_text', patch.receiptText);
    if (patch.claimedAt !== undefined) push('claimed_at', patch.claimedAt);
    if (!sets.length) return null;
    // Transição condicional (gap 6.2): quem perde a corrida não grava nada.
    const { rows } = await this.pool.query(
      `UPDATE cobrancas SET ${sets.join(', ')} WHERE id = $1 AND status = ANY($2::text[]) RETURNING *`,
      params,
    );
    return rows[0] ? mapCobranca(rows[0]) : null;
  }

  async createChargeAtomic(input: CreateChargeAtomicInput): Promise<CreateChargeAtomicResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (input.idempotency) {
        const { rows } = await client.query(
          `SELECT c.*, k.body_hash AS idem_body_hash FROM cobrancas c
           JOIN idempotency_keys k ON k.cobranca_id = c.id WHERE k.key = $1`,
          [input.idempotency.key],
        );
        if (rows[0]) {
          await client.query('COMMIT');
          return rows[0].idem_body_hash === input.idempotency.bodyHash
            ? { kind: 'replay', cobranca: mapCobranca(rows[0]) }
            : { kind: 'conflict' };
        }
      }
      const d = input.data;
      const { rows } = await client.query(
        `INSERT INTO cobrancas (cliente_id, descricao, amount_cents, vencimento, frequencia, status, brcode, portal_token, paid_at, paid_confirmed_by, receipt_text, claimed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
        [d.clienteId, d.descricao, d.amountCents, d.vencimento, d.frequencia,
         d.status, d.brcode, d.portalToken, d.paidAt ?? null, d.paidConfirmedBy ?? null,
         d.receiptText ?? null, d.claimedAt ?? null],
      );
      const cobranca = mapCobranca(rows[0]);
      for (const [tipo, scheduledAt] of Object.entries(input.reminders)) {
        await client.query(
          `INSERT INTO lembretes (cobranca_id, tipo, scheduled_at) VALUES ($1, $2, $3)
           ON CONFLICT (cobranca_id, tipo) DO NOTHING`,
          [cobranca.id, tipo, scheduledAt],
        );
      }
      await client.query(
        'INSERT INTO eventos (tipo, cobranca_id, payload) VALUES ($1, $2, $3)',
        ['cobranca.criada', cobranca.id, JSON.stringify(input.eventoPayload)],
      );
      if (input.idempotency) {
        await client.query(
          'INSERT INTO idempotency_keys (key, cobranca_id, body_hash) VALUES ($1, $2, $3)',
          [input.idempotency.key, cobranca.id, input.idempotency.bodyHash],
        );
      }
      await client.query('COMMIT');
      return { kind: 'created', cobranca };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      // Corrida com a mesma chave: a transação perdedora desfaz a cobrança
      // duplicada e devolve a original (ou conflito de corpo).
      const code = (err as { code?: string }).code;
      if (code === '23505' && input.idempotency) {
        const { rows } = await this.pool.query(
          `SELECT c.*, k.body_hash AS idem_body_hash FROM cobrancas c
           JOIN idempotency_keys k ON k.cobranca_id = c.id WHERE k.key = $1`,
          [input.idempotency.key],
        );
        if (rows[0]) {
          return rows[0].idem_body_hash === input.idempotency.bodyHash
            ? { kind: 'replay', cobranca: mapCobranca(rows[0]) }
            : { kind: 'conflict' };
        }
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async confirmChargeAtomic(
    input: ConfirmChargeAtomicInput,
  ): Promise<{ confirmed: Cobranca; next: Cobranca | null } | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `UPDATE cobrancas SET status = 'recebida', paid_at = $2, paid_confirmed_by = $3
         WHERE id = $1 AND status IN ('aguardando_confirmacao', 'a_receber', 'atrasada')
         RETURNING *`,
        [input.id, input.paidAt, input.confirmedBy],
      );
      if (!rows[0]) {
        await client.query('ROLLBACK');
        return null;
      }
      const confirmed = mapCobranca(rows[0]);
      await client.query(
        'INSERT INTO eventos (tipo, cobranca_id, payload) VALUES ($1, $2, $3)',
        ['pagamento.confirmado', input.id, JSON.stringify({
          confirmedBy: input.confirmedBy,
          amountCents: input.amountCents,
        })],
      );
      let next: Cobranca | null = null;
      if (input.next) {
        const d = input.next.data;
        const inserted = await client.query(
          `INSERT INTO cobrancas (cliente_id, descricao, amount_cents, vencimento, frequencia, status, brcode, portal_token)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
          [d.clienteId, d.descricao, d.amountCents, d.vencimento, d.frequencia,
           d.status, d.brcode, d.portalToken],
        );
        next = mapCobranca(inserted.rows[0]);
        for (const [tipo, scheduledAt] of Object.entries(input.next.reminders)) {
          await client.query(
            `INSERT INTO lembretes (cobranca_id, tipo, scheduled_at) VALUES ($1, $2, $3)
             ON CONFLICT (cobranca_id, tipo) DO NOTHING`,
            [next.id, tipo, scheduledAt],
          );
        }
        await client.query(
          'INSERT INTO eventos (tipo, cobranca_id, payload) VALUES ($1, $2, $3)',
          ['cobranca.criada', next.id, JSON.stringify({
            recorrenciaDe: input.id,
            vencimento: next.vencimento,
          })],
        );
      }
      await client.query('COMMIT');
      return { confirmed, next };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async scheduleReminders(cobrancaId: string, schedule: Record<string, string>): Promise<Lembrete[]> {
    const created: Lembrete[] = [];
    for (const [tipo, scheduledAt] of Object.entries(schedule)) {
      const { rows } = await this.pool.query(
        `INSERT INTO lembretes (cobranca_id, tipo, scheduled_at) VALUES ($1, $2, $3)
         ON CONFLICT (cobranca_id, tipo) DO NOTHING RETURNING *`,
        [cobrancaId, tipo, scheduledAt],
      );
      if (rows[0]) {
        const r = rows[0];
        created.push({
          id: r.id, cobrancaId: r.cobranca_id, tipo: r.tipo,
          scheduledAt: new Date(r.scheduled_at).toISOString(),
          sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
          status: r.status, attempts: r.attempts, lastError: r.last_error,
        });
      }
    }
    return created;
  }

  async listDueReminders(nowISO: string): Promise<Lembrete[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM lembretes WHERE status <> 'enviado' AND scheduled_at <= $1 ORDER BY scheduled_at`,
      [nowISO],
    );
    return rows.map((r) => ({
      id: r.id, cobrancaId: r.cobranca_id, tipo: r.tipo,
      scheduledAt: new Date(r.scheduled_at).toISOString(),
      sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
      status: r.status, attempts: r.attempts, lastError: r.last_error,
    }));
  }

  async markReminderSent(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE lembretes SET status = 'enviado', sent_at = NOW(), attempts = attempts + 1 WHERE id = $1`, [id],
    );
  }

  async markReminderFailed(id: string, error: string): Promise<void> {
    await this.pool.query(
      `UPDATE lembretes SET status = 'falhou', attempts = attempts + 1, last_error = $2 WHERE id = $1`,
      [id, error.slice(0, 500)],
    );
  }

  async addEvento(tipo: string, cobrancaId: string | null, payload: Record<string, unknown>): Promise<Evento> {
    const { rows } = await this.pool.query(
      'INSERT INTO eventos (tipo, cobranca_id, payload) VALUES ($1, $2, $3) RETURNING id, tipo, cobranca_id, payload, created_at',
      [tipo, cobrancaId, JSON.stringify(payload)],
    );
    const r = rows[0];
    return { id: r.id, tipo: r.tipo, cobrancaId: r.cobranca_id, payload: r.payload, createdAt: new Date(r.created_at).toISOString() };
  }

  async listEventos(cobrancaId: string): Promise<Evento[]> {
    const { rows } = await this.pool.query(
      'SELECT id, tipo, cobranca_id, payload, created_at FROM eventos WHERE cobranca_id = $1 ORDER BY created_at',
      [cobrancaId],
    );
    return rows.map((r) => ({ id: r.id, tipo: r.tipo, cobrancaId: r.cobranca_id, payload: r.payload, createdAt: new Date(r.created_at).toISOString() }));
  }

  async dashboardSummary(nowISO: string): Promise<DashboardSummary> {
    const mes = nowISO.slice(0, 7);
    const { rows } = await this.pool.query(
      `SELECT
         COALESCE(SUM(amount_cents) FILTER (WHERE status = 'a_receber'), 0)::int AS a_receber_cents,
         COUNT(*) FILTER (WHERE status = 'a_receber')::int AS a_receber_count,
         COALESCE(SUM(amount_cents) FILTER (WHERE status = 'atrasada'), 0)::int AS atrasado_cents,
         COUNT(*) FILTER (WHERE status = 'atrasada')::int AS atrasado_count,
         COALESCE(SUM(amount_cents) FILTER (WHERE status = 'recebida' AND to_char(paid_at, 'YYYY-MM') = $1), 0)::int AS recebido_mes_cents,
         COUNT(*) FILTER (WHERE status = 'recebida' AND to_char(paid_at, 'YYYY-MM') = $1)::int AS recebido_mes_count
       FROM cobrancas`,
      [mes],
    );
    const { rows: byMonthRows } = await this.pool.query(
      `SELECT to_char(vencimento, 'YYYY-MM') AS mes,
         COALESCE(SUM(amount_cents) FILTER (WHERE status = 'recebida'), 0)::int AS recebido_cents,
         COALESCE(SUM(amount_cents) FILTER (WHERE status IN ('a_receber', 'atrasada')), 0)::int AS a_receber_cents
       FROM cobrancas GROUP BY 1 ORDER BY 1`,
    );
    const r = rows[0];
    return {
      aReceberCents: r.a_receber_cents,
      aReceberCount: r.a_receber_count,
      atrasadoCents: r.atrasado_cents,
      atrasadoCount: r.atrasado_count,
      recebidoMesCents: r.recebido_mes_cents,
      recebidoMesCount: r.recebido_mes_count,
      byMonth: byMonthRows.map((x) => ({ mes: x.mes, recebidoCents: x.recebido_cents, aReceberCents: x.a_receber_cents })),
    };
  }

  async refreshOverdue(nowISODate: string): Promise<number> {
    const { rowCount } = await this.pool.query(
      `UPDATE cobrancas SET status = 'atrasada' WHERE status = 'a_receber' AND vencimento < $1::date`,
      [nowISODate],
    );
    return rowCount ?? 0;
  }
}
