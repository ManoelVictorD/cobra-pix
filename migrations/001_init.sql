-- cobra-pix — migração inicial (001)
-- Postgres 16. Dinheiro em centavos inteiros. Eventos append-only.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS clientes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  nome TEXT NOT NULL CHECK (char_length(nome) BETWEEN 1 AND 120),
  whatsapp TEXT NOT NULL CHECK (char_length(whatsapp) BETWEEN 8 AND 20),
  email TEXT CHECK (email IS NULL OR char_length(email) <= 160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cobrancas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  cliente_id UUID NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  descricao TEXT NOT NULL CHECK (char_length(descricao) BETWEEN 1 AND 200),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  vencimento DATE NOT NULL,
  frequencia TEXT NOT NULL CHECK (frequencia IN ('avulsa', 'semanal', 'mensal')),
  status TEXT NOT NULL CHECK (status IN ('a_receber', 'atrasada', 'recebida', 'cancelada', 'aguardando_confirmacao')),
  brcode TEXT NOT NULL,
  portal_token TEXT NOT NULL UNIQUE,
  paid_at TIMESTAMPTZ,
  paid_confirmed_by TEXT,
  receipt_text TEXT CHECK (receipt_text IS NULL OR char_length(receipt_text) <= 500),
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lembretes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cobranca_id UUID NOT NULL REFERENCES cobrancas(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('antes3d', 'vencimento', 'atraso3d', 'atraso7d')),
  scheduled_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'enviado', 'falhou')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  -- Idempotência da régua: um tipo de lembrete por cobrança, no máximo.
  UNIQUE (cobranca_id, tipo)
);

CREATE TABLE IF NOT EXISTS eventos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  cobranca_id UUID REFERENCES cobrancas(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cobrancas_tenant_vencimento_status
  ON cobrancas (tenant_id, vencimento, status);
CREATE INDEX IF NOT EXISTS idx_cobrancas_portal_token ON cobrancas (portal_token);
CREATE INDEX IF NOT EXISTS idx_lembretes_scheduled_status
  ON lembretes (scheduled_at, status);
CREATE INDEX IF NOT EXISTS idx_eventos_cobranca ON eventos (cobranca_id, created_at);
