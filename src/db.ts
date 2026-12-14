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
  CreateChargeAtomicResult, DashboardSummary, Evento, Lembrete, NovaCobranca, Store,
} from './store.js';
import {
  LEASE_LEMBRETE_SEGUNDOS, MAX_TENTATIVAS_LEMBRETE, backoffLembreteMs,
  hashPortalToken, materializarCobranca, newPortalToken, portalTokenExpiry,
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

export const MIGRATION_004 = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations', '004_portal_token_hash_lembretes.sql'),
  'utf8',
);

export async function runMigrations(pool: Pool): Promise<void> {
  await pool.query(MIGRATION_001);
  await pool.query(MIGRATION_002);
  await pool.query(MIGRATION_003);
  await pool.query(MIGRATION_004);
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
  portal_token_hash: string;
  portal_token_expires_at: Date | null;
  portal_token_revoked_at: Date | null;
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
    portalTokenHash: row.portal_token_hash,
    portalTokenExpiresAt: toISO(row.portal_token_expires_at),
    portalTokenRevokedAt: toISO(row.portal_token_revoked_at),
    paidAt: toISO(row.paid_at),
    paidConfirmedBy: row.paid_confirmed_by,
    receiptText: row.receipt_text,
    claimedAt: toISO(row.claimed_at),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

type LembreteRow = {
  id: string; cobranca_id: string; tipo: string; scheduled_at: Date;
  sent_at: Date | null; status: string; attempts: number; last_error: string | null;
  claim_expires_at: Date | null; next_attempt_at: Date | null;
};

function mapLembrete(r: LembreteRow): Lembrete {
  return {
    id: r.id, cobrancaId: r.cobranca_id, tipo: r.tipo as Lembrete['tipo'],
    scheduledAt: new Date(r.scheduled_at).toISOString(),
    sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
    status: r.status as Lembrete['status'], attempts: r.attempts,
    lastError: r.last_error,
    claimExpiresAt: r.claim_expires_at ? new Date(r.claim_expires_at).toISOString() : null,
    nextAttemptAt: r.next_attempt_at ? new Date(r.next_attempt_at).toISOString() : null,
  };
}

const INSERT_COBRANCA = `INSERT INTO cobrancas (cliente_id, descricao, amount_cents, vencimento, frequencia, status, brcode, portal_token, portal_token_hash, portal_token_expires_at, paid_at, paid_confirmed_by, receipt_text, claimed_at)
 VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10, $11, $12, $13) RETURNING *`;

function paramsCobranca(data: NovaCobranca): unknown[] {
  const m = materializarCobranca(data); // token em claro vira hash aqui
  return [m.clienteId, m.descricao, m.amountCents, m.vencimento, m.frequencia,
    m.status, m.brcode, m.portalTokenHash, m.portalTokenExpiresAt,
    m.paidAt ?? null, m.paidConfirmedBy ?? null, m.receiptText ?? null, m.claimedAt ?? null];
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

  async createCobranca(data: NovaCobranca): Promise<Cobranca> {
    const { rows } = await this.pool.query(INSERT_COBRANCA, paramsCobranca(data));
    return mapCobranca(rows[0]);
  }

  async getCobranca(id: string): Promise<Cobranca | null> {
    const { rows } = await this.pool.query('SELECT * FROM cobrancas WHERE id = $1', [id]);
    return rows[0] ? mapCobranca(rows[0]) : null;
  }

  async getCobrancaByToken(token: string): Promise<Cobranca | null> {
    // Busca pelo HASH; expirado/revogado = não existe (404, sem vazar).
    const { rows } = await this.pool.query(
      `SELECT * FROM cobrancas WHERE portal_token_hash = $1
        AND portal_token_revoked_at IS NULL
        AND (portal_token_expires_at IS NULL OR portal_token_expires_at > NOW())`,
      [hashPortalToken(token)],
    );
    return rows[0] ? mapCobranca(rows[0]) : null;
  }

  async rotatePortalToken(id: string): Promise<string | null> {
    const cobranca = await this.getCobranca(id);
    if (!cobranca) return null;
    const token = newPortalToken();
    const { rowCount } = await this.pool.query(
      `UPDATE cobrancas SET portal_token = NULL, portal_token_hash = $2,
         portal_token_expires_at = $3, portal_token_revoked_at = NULL WHERE id = $1`,
      [id, hashPortalToken(token), portalTokenExpiry(cobranca.vencimento)],
    );
    return (rowCount ?? 0) > 0 ? token : null;
  }

  async revokePortalToken(id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      'UPDATE cobrancas SET portal_token_revoked_at = NOW() WHERE id = $1', [id],
    );
    return (rowCount ?? 0) > 0;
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
      const { rows } = await client.query(INSERT_COBRANCA, paramsCobranca(input.data));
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
        const inserted = await client.query(INSERT_COBRANCA, paramsCobranca(input.next.data));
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
      if (rows[0]) created.push(mapLembrete(rows[0]));
    }
    return created;
  }

  async listDueReminders(nowISO: string): Promise<Lembrete[]> {
    const { rows } = await this.pool.query(
      `SELECT * FROM lembretes
        WHERE scheduled_at <= $1 AND attempts < $2 AND (
          status = 'pendente'
          OR (status = 'falhou' AND (next_attempt_at IS NULL OR next_attempt_at <= $1))
          OR (status = 'enviando' AND (claim_expires_at IS NULL OR claim_expires_at <= $1))
        )
        ORDER BY scheduled_at`,
      [nowISO, MAX_TENTATIVAS_LEMBRETE],
    );
    return rows.map(mapLembrete);
  }

  async claimReminder(id: string, nowISO: string): Promise<Lembrete | null> {
    // Claim atômico: um UPDATE condicional só — duas instâncias disputando
    // o mesmo lembrete, exatamente uma recebe a linha de volta.
    const lease = new Date(
      new Date(nowISO).getTime() + LEASE_LEMBRETE_SEGUNDOS * 1000,
    ).toISOString();
    const { rows } = await this.pool.query(
      `UPDATE lembretes
          SET status = 'enviando', attempts = attempts + 1, claim_expires_at = $3
        WHERE id = $1 AND scheduled_at <= $2 AND attempts < $4 AND (
          status = 'pendente'
          OR (status = 'falhou' AND (next_attempt_at IS NULL OR next_attempt_at <= $2))
          OR (status = 'enviando' AND (claim_expires_at IS NULL OR claim_expires_at <= $2))
        )
        RETURNING *`,
      [id, nowISO, lease, MAX_TENTATIVAS_LEMBRETE],
    );
    return rows[0] ? mapLembrete(rows[0]) : null;
  }

  async markReminderSent(id: string): Promise<void> {
    await this.pool.query(
      `UPDATE lembretes SET status = 'enviado', sent_at = NOW(), claim_expires_at = NULL
        WHERE id = $1 AND status = 'enviando'`, [id],
    );
  }

  async markReminderFailed(id: string, error: string, nowISO: string): Promise<void> {
    const { rows } = await this.pool.query(
      'SELECT attempts FROM lembretes WHERE id = $1', [id],
    );
    const attempts = (rows[0]?.attempts as number | undefined) ?? MAX_TENTATIVAS_LEMBRETE;
    const nextAttemptAt =
      attempts >= MAX_TENTATIVAS_LEMBRETE
        ? null
        : new Date(new Date(nowISO).getTime() + backoffLembreteMs(attempts)).toISOString();
    await this.pool.query(
      `UPDATE lembretes SET status = 'falhou', last_error = $2,
         claim_expires_at = NULL, next_attempt_at = $3
        WHERE id = $1 AND status = 'enviando'`,
      [id, error.slice(0, 500), nextAttemptAt],
    );
  }

  async markReminderSkipped(id: string, motivo: string): Promise<void> {
    await this.pool.query(
      `UPDATE lembretes SET status = 'pulado', last_error = $2,
         claim_expires_at = NULL, next_attempt_at = NULL
        WHERE id = $1 AND status = 'enviando'`,
      [id, motivo.slice(0, 500)],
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
