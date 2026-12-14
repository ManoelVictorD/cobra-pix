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
import { randomUUID, randomBytes, createHash, timingSafeEqual } from 'node:crypto';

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
  /** SHA-256 do token do portal — o token em claro NUNCA é guardado
   * (14/12): vazamento do banco não entrega link vivo. O claro só existe
   * no momento da criação/rotação/lembrete e é devolvido uma vez. */
  portalTokenHash: string;
  portalTokenExpiresAt?: string | null;
  portalTokenRevokedAt?: string | null;
  paidAt?: string | null;
  paidConfirmedBy?: string | null;
  receiptText?: string | null;
  claimedAt?: string | null;
  createdAt: string;
}

export type ReminderStatus = 'pendente' | 'enviando' | 'enviado' | 'falhou' | 'pulado';

export interface Lembrete {
  id: string;
  cobrancaId: string;
  tipo: 'antes3d' | 'vencimento' | 'atraso3d' | 'atraso7d';
  scheduledAt: string;
  sentAt?: string | null;
  status: ReminderStatus;
  attempts: number;
  lastError?: string | null;
  /** Lease do claim atômico (status 'enviando'): outro processo só pode
   * reivindicar de novo depois que o lease expira (crash no meio). */
  claimExpiresAt?: string | null;
  /** Backoff: próxima tentativa só a partir daqui (null = sem retry). */
  nextAttemptAt?: string | null;
}

/** Teto de tentativas da régua (14/12): falha repetida não reenvia para
 * sempre — depois do teto o lembrete fica 'falhou' definitivo. */
export const MAX_TENTATIVAS_LEMBRETE = 5;
export const LEASE_LEMBRETE_SEGUNDOS = 120;

/** Backoff exponencial entre tentativas: 5min, 10, 20, 40 (teto 1h). */
export function backoffLembreteMs(attempts: number): number {
  return Math.min(60 * 60_000, 5 * 60_000 * 2 ** Math.max(0, attempts - 1));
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

export function hashPortalToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Expiração do link: vencimento + 30 dias (ou 7 dias a partir de agora,
 * o que for maior — cobrança já vencida ainda ganha link utilizável). */
export function portalTokenExpiry(vencimentoISODate: string, now = new Date()): string {
  const venc = new Date(`${vencimentoISODate}T23:59:59.999Z`).getTime();
  const expira = Math.max(venc + 30 * 86_400_000, now.getTime() + 7 * 86_400_000);
  return new Date(expira).toISOString();
}

/** Entrada de criação: token em claro transitório (hashado pelo store). */
export type NovaCobranca = Omit<
  Cobranca,
  'id' | 'createdAt' | 'portalTokenHash' | 'portalTokenExpiresAt' | 'portalTokenRevokedAt'
> & { portalToken: string };

export function materializarCobranca(data: NovaCobranca): Omit<Cobranca, 'id' | 'createdAt'> {
  const { portalToken, ...resto } = data;
  return {
    ...resto,
    portalTokenHash: hashPortalToken(portalToken),
    portalTokenExpiresAt: portalTokenExpiry(data.vencimento),
    portalTokenRevokedAt: null,
  };
}

export function portalTokenValido(c: Cobranca, now = new Date()): boolean {
  if (c.portalTokenRevokedAt) return false;
  if (c.portalTokenExpiresAt && new Date(c.portalTokenExpiresAt) <= now) return false;
  return true;
}

/** Criação atômica de cobrança (gap 6.2): cobrança + lembretes + evento +
 *  chave de idempotência (com hash do corpo) numa transação só. */
export interface CreateChargeAtomicInput {
  data: NovaCobranca;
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
    data: NovaCobranca;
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
  createCobranca(data: NovaCobranca): Promise<Cobranca>;
  getCobranca(id: string): Promise<Cobranca | null>;
  getCobrancaByToken(token: string): Promise<Cobranca | null>;
  /** Rotaciona o token (revoga o anterior) e devolve o novo em claro,
   * uma única vez. Null se a cobrança não existe. */
  rotatePortalToken(id: string): Promise<string | null>;
  /** Revoga o link do portal sem gerar outro. */
  revokePortalToken(id: string): Promise<boolean>;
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
  /** Claim atômico ANTES do envio (14/12): pendente/falhou devido (com
   * backoff vencido e tentativas abaixo do teto) ou 'enviando' com lease
   * expirado viram 'enviando' com lease novo e attempts+1. Null = outro
   * processo já reivindicou / não é hora / teto atingido. */
  claimReminder(id: string, nowISO: string): Promise<Lembrete | null>;
  markReminderSent(id: string): Promise<void>;
  markReminderFailed(id: string, error: string, nowISO: string): Promise<void>;
  /** Status próprio para pulado (cobrança paga/cancelada) — nunca mais
   * disfarçado de 'enviado' na auditoria. */
  markReminderSkipped(id: string, motivo: string): Promise<void>;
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

export function lembreteDevido(l: Lembrete, nowISO: string): boolean {
  if (l.scheduledAt > nowISO || l.attempts >= MAX_TENTATIVAS_LEMBRETE) return false;
  if (l.status === 'pendente') return true;
  if (l.status === 'falhou') return !l.nextAttemptAt || l.nextAttemptAt <= nowISO;
  if (l.status === 'enviando') {
    // Lease expirado = processo morreu no meio; pode reivindicar de novo.
    return !l.claimExpiresAt || l.claimExpiresAt <= nowISO;
  }
  return false; // enviado | pulado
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

  async createCobranca(data: NovaCobranca): Promise<Cobranca> {
    const cobranca: Cobranca = { id: randomUUID(), createdAt: nowISO(), ...materializarCobranca(data) };
    this.cobrancas.set(cobranca.id, cobranca);
    return cobranca;
  }

  async getCobranca(id: string): Promise<Cobranca | null> {
    return this.cobrancas.get(id) ?? null;
  }

  async getCobrancaByToken(token: string): Promise<Cobranca | null> {
    const hash = Buffer.from(hashPortalToken(token), 'hex');
    for (const cob of this.cobrancas.values()) {
      const guardado = Buffer.from(cob.portalTokenHash, 'hex');
      if (guardado.length === hash.length && timingSafeEqual(guardado, hash)) {
        return portalTokenValido(cob) ? cob : null;
      }
    }
    return null;
  }

  async rotatePortalToken(id: string): Promise<string | null> {
    const cob = this.cobrancas.get(id);
    if (!cob) return null;
    const token = newPortalToken();
    cob.portalTokenHash = hashPortalToken(token);
    cob.portalTokenExpiresAt = portalTokenExpiry(cob.vencimento);
    cob.portalTokenRevokedAt = null;
    return token;
  }

  async revokePortalToken(id: string): Promise<boolean> {
    const cob = this.cobrancas.get(id);
    if (!cob) return false;
    cob.portalTokenRevokedAt = nowISO();
    return true;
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
    const cobranca: Cobranca = { id: randomUUID(), createdAt: nowISO(), ...materializarCobranca(input.data) };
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
      next = { id: randomUUID(), createdAt: nowISO(), ...materializarCobranca(input.next.data) };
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
      .filter((l) => lembreteDevido(l, nowISO))
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  }

  async claimReminder(id: string, nowISO: string): Promise<Lembrete | null> {
    // Sem await entre checar e gravar: claim atômico no event loop.
    const l = this.lembretes.get(id);
    if (!l || !lembreteDevido(l, nowISO)) return null;
    l.status = 'enviando';
    l.attempts += 1;
    l.claimExpiresAt = new Date(
      new Date(nowISO).getTime() + LEASE_LEMBRETE_SEGUNDOS * 1000,
    ).toISOString();
    return l;
  }

  async markReminderSent(id: string): Promise<void> {
    const l = this.lembretes.get(id);
    if (l && l.status === 'enviando') {
      l.status = 'enviado';
      l.sentAt = nowISO();
      l.claimExpiresAt = null;
    }
  }

  async markReminderFailed(id: string, error: string, nowISO: string): Promise<void> {
    const l = this.lembretes.get(id);
    if (l && l.status === 'enviando') {
      l.status = 'falhou';
      l.lastError = error.slice(0, 500);
      l.claimExpiresAt = null;
      l.nextAttemptAt =
        l.attempts >= MAX_TENTATIVAS_LEMBRETE
          ? null // teto atingido: falha definitiva, sem novo retry
          : new Date(new Date(nowISO).getTime() + backoffLembreteMs(l.attempts)).toISOString();
    }
  }

  async markReminderSkipped(id: string, motivo: string): Promise<void> {
    const l = this.lembretes.get(id);
    if (l && l.status === 'enviando') {
      l.status = 'pulado';
      l.lastError = motivo.slice(0, 500);
      l.claimExpiresAt = null;
      l.nextAttemptAt = null;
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
