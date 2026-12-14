/** Cliente HTTP do painel: sessão por cookie + CSRF. */
export interface Cliente {
  id: string;
  nome: string;
  whatsapp: string;
  email?: string | null;
}

export interface Cobranca {
  id: string;
  clienteId: string;
  descricao: string;
  amountCents: number;
  vencimento: string;
  frequencia: 'avulsa' | 'semanal' | 'mensal';
  status: 'a_receber' | 'atrasada' | 'recebida' | 'cancelada' | 'aguardando_confirmacao';
  brcode: string;
  // Token do portal não vem na listagem (guardado só como hash no
  // servidor): o link é gerado por rotação, uma vez, sob demanda.
  portalToken?: string | null;
  portalTokenExpiresAt?: string | null;
  portalTokenRevokedAt?: string | null;
  paidAt?: string | null;
  receiptText?: string | null;
}

export interface Dashboard {
  aReceberCents: number;
  aReceberCount: number;
  atrasadoCents: number;
  atrasadoCount: number;
  recebidoMesCents: number;
  recebidoMesCount: number;
  byMonth: { mes: string; recebidoCents: number; aReceberCents: number }[];
}

export const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatBRL = (cents: number) => BRL.format(cents / 100);
export const formatDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

const STATUS_LABEL: Record<Cobranca['status'], string> = {
  a_receber: 'A receber',
  atrasada: 'Atrasada',
  recebida: 'Recebida',
  cancelada: 'Cancelada',
  aguardando_confirmacao: 'Aguardando confirmação',
};
export const statusLabel = (s: Cobranca['status']) => STATUS_LABEL[s];

let csrfToken: string | null = null;

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (init.body) headers['Content-Type'] = 'application/json';
  if (csrfToken && init.method && init.method !== 'GET') headers['x-csrf-token'] = csrfToken;
  const res = await fetch(path, { ...init, headers, credentials: 'include' });
  if (res.status === 401) throw new Error('unauthorized');
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Erro ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  async login(email: string, password: string) {
    const data = await request<{ csrfToken: string; email: string }>('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    csrfToken = data.csrfToken;
    return data;
  },
  async logout() {
    await request('/v1/auth/logout', { method: 'POST' });
    csrfToken = null;
  },
  me: () => request<{ email: string }>('/v1/me'),
  listClientes: () => request<Cliente[]>('/v1/clientes'),
  createCliente: (data: { nome: string; whatsapp: string; email?: string }) =>
    request<Cliente>('/v1/clientes', { method: 'POST', body: JSON.stringify(data) }),
  deleteCliente: (id: string) => request(`/v1/clientes/${id}`, { method: 'DELETE' }),
  listCobrancas: (status?: string) =>
    request<Cobranca[]>(`/v1/cobrancas${status ? `?status=${status}` : ''}`),
  createCobranca: (data: { clienteId: string; descricao: string; amountCents: number; vencimento: string; frequencia: string }) =>
    request<Cobranca>('/v1/cobrancas', { method: 'POST', body: JSON.stringify(data) }),
  confirmCobranca: (id: string) =>
    request<Cobranca>(`/v1/cobrancas/${id}/confirm`, { method: 'POST', body: '{}' }),
  cancelCobranca: (id: string) =>
    request<Cobranca>(`/v1/cobrancas/${id}/cancel`, { method: 'POST', body: '{}' }),
  dashboard: () => request<Dashboard>('/v1/dashboard'),
  rotatePortalToken: (id: string) =>
    request<{ portalToken: string; portalUrl: string }>(`/v1/cobrancas/${id}/portal-token`, {
      method: 'POST',
      body: '{}',
    }),
};

export const portalApi = {
  get: (token: string) =>
    request<{
      descricao: string;
      amountCents: number;
      vencimento: string;
      status: string;
      brcode: string;
      clienteNome: string;
    }>(`/p/${token}`),
  claimPaid: (token: string, receiptText?: string) =>
    request(`/p/${token}/paid`, { method: 'POST', body: JSON.stringify({ receiptText }) }),
};
