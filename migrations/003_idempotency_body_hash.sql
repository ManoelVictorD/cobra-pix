-- cobra-pix — migração 003 (auditoria 12/12, gap 6.2)
-- Hash do corpo na chave de idempotência: mesma chave com corpo diferente
-- é conflito (409), não replay silencioso da cobrança original.
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS body_hash TEXT;
