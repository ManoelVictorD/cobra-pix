/**
 * Camada de dados.
 *
 * `Store` é a interface usada por rotas e serviços. Há duas implementações:
 * - `MemoryStore`: em memória, usada nos testes de API (sem banco).
 * - `PostgresStore` (em db.ts): Postgres 16, usada em produção e nos testes
 *   de integração do CI.
 *
 * Regras de integridade (valem nas duas):
 * - Excluir um cliente apaga as cobranças associadas (documentado no README).
 * - Lembrete é único por (cobranca_id, tipo): a régua nunca duplica.
 * - Eventos são append-only (sem UPDATE/DELETE).
 */
import { randomUUID, randomBytes } from 'node:crypto';

export type ChargeStatus =
  | 'a_receber'
  | 'atrasada'
  | 'recebida'
  | 'cancelada'
  | 'aguardando_confirmacao';

export interface Cliente {
  id: string;
  nome: string;
  whatsapp: string;
  email?: string | null;
  createdAt: string;
}

export interface Cobranca {
  id: string;
  clienteId: string;
  descricao: string;
  amountCents: number;
  /** Vencimento, "YYYY-MM-DD". */
  vencimento: string;
  frequencia: 'avulsa' | 'semanal' | 'mensal';
  status: ChargeStatus;
  brcode: string;
  portalToken: string;
  paidAt?: string | null;
  paidConfirmedBy?: string | null;
  receiptText?: string | null;
  claimedAt?: string | null;
  createdAt: string;
}

export type ReminderStatus = 'pendente' | 'enviado' | 'falhou';

export interface Lembrete {
  id: string;
  cobrancaId: string;
  tipo: 'antes3d' | 'vencimento' | 'atraso3d' | 'atraso7d';
  scheduledAt: string;
  sentAt?: string | null;
  status: ReminderStatus;
  attempts: number;
  lastError?: string | null;
}

export interface Evento {
  id: string;
  tipo: string;
  cobrancaId?: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface DashboardSummary {
  aReceberCents: number;
  aReceberCount: number;
  atrasadoCents: number;
  atrasadoCount: number;
  recebidoMesCents: number;
  recebidoMesCount: number;
  byMonth: { mes: string; recebidoCents: number; aReceberCents: number }[];
}

export function newPortalToken(): string {
  // 128 bits aleatórios — o portal público só existe por este token.
  return randomBytes(16).toString('hex');
}

/** Criação atômica de cobrança (gap 6.2): cobrança + lembretes + evento +
 *  chave de idempotência (com hash do corpo) numa transação só. */
export interface CreateChargeAtomicInput {
  data: Omit<Cobranca, 'id' | 'createdAt'>;
  reminders: Record<string, string>;
  eventoPayload: Record<string, unknown>;
  idempotency?: { key: string; bodyHash: string };
}

export type CreateChargeAtomicResult =
  | { kind: 'created' | 'replay'; cobranca: Cobranca }
  | { kind: 'conflict' };

/** Confirmação atômica (gap 6.2): transição condicional + evento +
 *  próxima recorrência (cobrança + lembretes + evento) numa transação. */
export interface ConfirmChargeAtomicInput {
  id: string;
  paidAt: string;
  confirmedBy: string;
  amountCents: number;
  next: {
    data: Omit<Cobranca, 'id' | 'createdAt'>;
    reminders: Record<string, string>;
  } | null;
}

export interface Store {
  // Clientes
  createCliente(data: { nome: string; whatsapp: string; email?: string | null }): Promise<Cliente>;
  listClientes(limit?: number, offset?: number): Promise<Cliente[]>;
  getCliente(id: string): Promise<Cliente | null>;
  updateCliente(id: string, data: { nome: string; whatsapp: string; email?: string | null }): Promise<Cliente | null>;
  deleteCliente(id: string): Promise<boolean>;
  // Cobranças
  createCobranca(data: Omit<Cobranca, 'id' | 'createdAt'>): Promise<Cobranca>;
  getCobranca(id: string): Promise<Cobranca | null>;
  getCobrancaByToken(token: string): Promise<Cobranca | null>;
  listCobrancas(filter?: { status?: ChargeStatus; clienteId?: string; mes?: string; limit?: number; offset?: number }): Promise<Cobranca[]>;
  updateCobranca(id: string, patch: Partial<Pick<Cobranca, 'status' | 'paidAt' | 'paidConfirmedBy' | 'receiptText' | 'claimedAt'>>): Promise<Cobranca | null>;
  /** Transição condicional de status: só aplica se o status atual estiver
   *  em `from` (UPDATE ... WHERE status IN (...)). Null = perdeu a corrida. */
  transitionCobranca(
    id: string,
    from: ChargeStatus[],
    patch: Partial<Pick<Cobranca, 'status' | 'paidAt' | 'paidConfirmedBy' | 'receiptText' | 'claimedAt'>>,
  ): Promise<Cobranca | null>;
  createChargeAtomic(input: CreateChargeAtomicInput): Promise<CreateChargeAtomicResult>;
  /** Null = a cobrança já não estava confirmável (confirmação dupla). */
  confirmChargeAtomic(
    input: ConfirmChargeAtomicInput,
  ): Promise<{ confirmed: Cobranca; next: Cobranca | null } | null>;
  // Lembretes
  scheduleReminders(cobrancaId: string, schedule: Record<string, string>): Promise<Lembrete[]>;
  listDueReminders(nowISO: string): Promise<Lembrete[]>;
  markReminderSent(id: string): Promise<void>;
  markReminderFailed(id: string, error: string): Promise<void>;
  // Eventos + painel
  addEvento(tipo: string, cobrancaId: string | null, payload: Record<string, unknown>): Promise<Evento>;
  listEventos(cobrancaId: string): Promise<Evento[]>;
  dashboardSummary(nowISO: string): Promise<DashboardSummary>;
  /** Marca como atrasadas as cobranças vencidas ainda a receber. Retorna quantas. */
  refreshOverdue(nowISODate: string): Promise<number>;
}

function nowISO(): string {
  return new Date().toISOString();
}

export class MemoryStore implements Store {
  clientes = new Map<string, Cliente>();
  cobrancas = new Map<string, Cobranca>();
  lembretes = new Map<string, Lembrete>();
  eventos: Evento[] = [];
  idempotency = new Map<string, { cobranca: Cobranca; bodyHash: string }>();

  async createCliente(data: { nome: string; whatsapp: string; email?: string | null }): Promise<Cliente> {
    const cliente: Cliente = { id: randomUUID(), createdAt: nowISO(), ...data };
    this.clientes.set(cliente.id, cliente);
    return cliente;
  }

  async listClientes(limit = 1000, offset = 0): Promise<Cliente[]> {
    return [...this.clientes.values()]
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      .slice(offset, offset + limit);
  }

  async getCliente(id: string): Promise<Cliente | null> {
    return this.clientes.get(id) ?? null;
  }

  async updateCliente(id: string, data: { nome: string; whatsapp: string; email?: string | null }): Promise<Cliente | null> {
    const existing = this.clientes.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...data };
    this.clientes.set(id, updated);
    return updated;
  }

  async deleteCliente(id: string): Promise<boolean> {
    if (!this.clientes.has(id)) return false;
    this.clientes.delete(id);
    // Exclusão em cascata: as cobranças do cliente vão junto (documentado).
    for (const [cid, cob] of this.cobrancas) {
      if (cob.clienteId === id) {
        this.cobrancas.delete(cid);
        for (const [lid, lemb] of this.lembretes) {
          if (lemb.cobrancaId === cid) this.lembretes.delete(lid);
        }
      }
    }
    return true;
  }

  async createCobranca(data: Omit<Cobranca, 'id' | 'createdAt'>): Promise<Cobranca> {
    const cobranca: Cobranca = { id: randomUUID(), createdAt: nowISO(), ...data };
    this.cobrancas.set(cobranca.id, cobranca);
    return cobranca;
  }

  async getCobranca(id: string): Promise<Cobranca | null> {
    return this.cobrancas.get(id) ?? null;
  }

  async getCobrancaByToken(token: string): Promise<Cobranca | null> {
    for (const cob of this.cobrancas.values()) {
      if (cob.portalToken === token) return cob;
    }
    return null;
  }

  async listCobrancas(filter: { status?: ChargeStatus; clienteId?: string; mes?: string; limit?: number; offset?: number } = {}): Promise<Cobranca[]> {
    const limit = filter.limit ?? 1000;
    const offset = filter.offset ?? 0;
    return [...this.cobrancas.values()]
      .filter((c) => (!filter.status || c.status === filter.status) &&
        (!filter.clienteId || c.clienteId === filter.clienteId) &&
        (!filter.mes || c.vencimento.startsWith(filter.mes)))
      .sort((a, b) => a.vencimento.localeCompare(b.vencimento))
      .slice(offset, offset + limit);
  }

  async updateCobranca(id: string, patch: Partial<Pick<Cobranca, 'status' | 'paidAt' | 'paidConfirmedBy' | 'receiptText' | 'claimedAt'>>): Promise<Cobranca | null> {
    const existing = this.cobrancas.get(id);
    if (!existing) return null;
    const updated = { ...existing, ...patch };
    this.cobrancas.set(id, updated);
    return updated;
  }

  async transitionCobranca(
    id: string,
    from: ChargeStatus[],
    patch: Partial<Pick<Cobranca, 'status' | 'paidAt' | 'paidConfirmedBy' | 'receiptText' | 'claimedAt'>>,
  ): Promise<Cobranca | null> {
    // Sem await entre checar e gravar: atômico no event loop.
    const existing = this.cobrancas.get(id);
    if (!existing || !from.includes(existing.status)) return null;
    const updated = { ...existing, ...patch };
    this.cobrancas.set(id, updated);
    return updated;
  }

  async createChargeAtomic(input: CreateChargeAtomicInput): Promise<CreateChargeAtomicResult> {
    // Corpo síncrono (sem await): nenhuma outra tarefa intercala entre a
    // checagem da chave e a gravação completa — é a transação da memória.
    if (input.idempotency) {
      const existing = this.idempotency.get(input.idempotency.key);
      if (existing) {
        return existing.bodyHash === input.idempotency.bodyHash
          ? { kind: 'replay', cobranca: existing.cobranca }
          : { kind: 'conflict' };
      }
    }
    const cobranca: Cobranca = { id: randomUUID(), createdAt: nowISO(), ...input.data };
    this.cobrancas.set(cobranca.id, cobranca);
    for (const [tipo, scheduledAt] of Object.entries(input.reminders)) {
      const lembrete: Lembrete = {
        id: randomUUID(),
        cobrancaId: cobranca.id,
        tipo: tipo as Lembrete['tipo'],
        scheduledAt,
        status: 'pendente',
        attempts: 0,
      };
      this.lembretes.set(lembrete.id, lembrete);
    }
    this.eventos.push({
      id: randomUUID(),
      tipo: 'cobranca.criada',
      cobrancaId: cobranca.id,
      payload: input.eventoPayload,
      createdAt: nowISO(),
    });
    if (input.idempotency) {
      this.idempotency.set(input.idempotency.key, {
        cobranca,
        bodyHash: input.idempotency.bodyHash,
      });
    }
    return { kind: 'created', cobranca };
  }

  async confirmChargeAtomic(
    input: ConfirmChargeAtomicInput,
  ): Promise<{ confirmed: Cobranca; next: Cobranca | null } | null> {
    // Corpo síncrono: transição condicional + eventos + recorrência juntos.
    const existing = this.cobrancas.get(input.id);
    const confirmable: ChargeStatus[] = ['aguardando_confirmacao', 'a_receber', 'atrasada'];
    if (!existing || !confirmable.includes(existing.status)) return null;
    const confirmed: Cobranca = {
      ...existing,
      status: 'recebida',
      paidAt: input.paidAt,
      paidConfirmedBy: input.confirmedBy,
    };
    this.cobrancas.set(input.id, confirmed);
    this.eventos.push({
      id: randomUUID(),
      tipo: 'pagamento.confirmado',
      cobrancaId: input.id,
      payload: { confirmedBy: input.confirmedBy, amountCents: input.amountCents },
      createdAt: nowISO(),
    });
    let next: Cobranca | null = null;
    if (input.next) {
      next = { id: randomUUID(), createdAt: nowISO(), ...input.next.data };
      this.cobrancas.set(next.id, next);
      for (const [tipo, scheduledAt] of Object.entries(input.next.reminders)) {
        const lembrete: Lembrete = {
          id: randomUUID(),
          cobrancaId: next.id,
          tipo: tipo as Lembrete['tipo'],
          scheduledAt,
          status: 'pendente',
          attempts: 0,
        };
        this.lembretes.set(lembrete.id, lembrete);
      }
      this.eventos.push({
        id: randomUUID(),
        tipo: 'cobranca.criada',
        cobrancaId: next.id,
        payload: { recorrenciaDe: input.id, vencimento: next.vencimento },
        createdAt: nowISO(),
      });
    }
    return { confirmed, next };
  }

  async scheduleReminders(cobrancaId: string, schedule: Record<string, string>): Promise<Lembrete[]> {
    const created: Lembrete[] = [];
    for (const [tipo, scheduledAt] of Object.entries(schedule)) {
      // Idempotência por (cobranca_id, tipo): nunca agenda duas vezes.
      const exists = [...this.lembretes.values()].some(
        (l) => l.cobrancaId === cobrancaId && l.tipo === tipo,
      );
      if (exists) continue;
      const lembrete: Lembrete = {
        id: randomUUID(),
        cobrancaId,
        tipo: tipo as Lembrete['tipo'],
        scheduledAt,
        status: 'pendente',
        attempts: 0,
      };
      this.lembretes.set(lembrete.id, lembrete);
      created.push(lembrete);
    }
    return created;
  }

  async listDueReminders(nowISO: string): Promise<Lembrete[]> {
    return [...this.lembretes.values()]
      .filter((l) => l.status !== 'enviado' && l.scheduledAt <= nowISO)
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  }

  async markReminderSent(id: string): Promise<void> {
    const l = this.lembretes.get(id);
    if (l) {
      l.status = 'enviado';
      l.sentAt = nowISO();
      l.attempts += 1;
    }
  }

  async markReminderFailed(id: string, error: string): Promise<void> {
    const l = this.lembretes.get(id);
    if (l) {
      l.status = 'falhou';
      l.attempts += 1;
      l.lastError = error.slice(0, 500);
    }
  }

  async addEvento(tipo: string, cobrancaId: string | null, payload: Record<string, unknown>): Promise<Evento> {
    const evento: Evento = { id: randomUUID(), tipo, cobrancaId, payload, createdAt: nowISO() };
    this.eventos.push(evento);
    return evento;
  }

  async listEventos(cobrancaId: string): Promise<Evento[]> {
    return this.eventos.filter((e) => e.cobrancaId === cobrancaId);
  }

  async dashboardSummary(nowISO: string): Promise<DashboardSummary> {
    const mes = nowISO.slice(0, 7);
    const all = [...this.cobrancas.values()];
    const sum = (list: Cobranca[]) => list.reduce((acc, c) => acc + c.amountCents, 0);
    const aReceber = all.filter((c) => c.status === 'a_receber');
    const atrasadas = all.filter((c) => c.status === 'atrasada');
    const recebidasMes = all.filter((c) => c.status === 'recebida' && (c.paidAt ?? '').startsWith(mes));
    const byMonthMap = new Map<string, { recebidoCents: number; aReceberCents: number }>();
    for (const c of all) {
      const m = c.vencimento.slice(0, 7);
      const entry = byMonthMap.get(m) ?? { recebidoCents: 0, aReceberCents: 0 };
      if (c.status === 'recebida') entry.recebidoCents += c.amountCents;
      else if (c.status === 'a_receber' || c.status === 'atrasada') entry.aReceberCents += c.amountCents;
      byMonthMap.set(m, entry);
    }
    return {
      aReceberCents: sum(aReceber),
      aReceberCount: aReceber.length,
      atrasadoCents: sum(atrasadas),
      atrasadoCount: atrasadas.length,
      recebidoMesCents: sum(recebidasMes),
      recebidoMesCount: recebidasMes.length,
      byMonth: [...byMonthMap.entries()]
        .map(([m, v]) => ({ mes: m, ...v }))
        .sort((a, b) => a.mes.localeCompare(b.mes)),
    };
  }

  async refreshOverdue(nowISODate: string): Promise<number> {
    let count = 0;
    for (const cob of this.cobrancas.values()) {
      if (cob.status === 'a_receber' && cob.vencimento < nowISODate) {
        cob.status = 'atrasada';
        count += 1;
      }
    }
    return count;
  }
}
