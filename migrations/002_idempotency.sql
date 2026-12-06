-- cobra-pix — migração 002 (idempotência de criação de cobrança, A22)
-- Uma chave de idempotência por cobrança, no máximo: replay com a mesma
-- chave devolve a cobrança original sem criar outra. Sem a chave, nada muda.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  cobranca_id UUID NOT NULL REFERENCES cobrancas(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
