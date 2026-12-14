-- cobra-pix — migração 004 (auditoria 14/12): token do portal com hash,
-- expiração e revogação; lembretes idempotentes (claim/lease/backoff/pulado).
--
-- Compatibilidade: os links já enviados continuam funcionando — o hash é
-- calculado do token existente (SHA-256, mesmo cálculo do código) e só
-- depois o token em claro é zerado. A coluna antiga fica nulável nesta
-- migração (rollback não quebra por coluna ausente); um DROP futuro pode
-- removê-la quando nenhuma versão antiga puder subir. Idempotente: roda
-- em toda subida sem efeito colateral na segunda vez.

ALTER TABLE cobrancas ADD COLUMN IF NOT EXISTS portal_token_hash TEXT;
ALTER TABLE cobrancas ADD COLUMN IF NOT EXISTS portal_token_expires_at TIMESTAMPTZ;
ALTER TABLE cobrancas ADD COLUMN IF NOT EXISTS portal_token_revoked_at TIMESTAMPTZ;

-- Backfill do hash a partir do token em claro ainda presente.
UPDATE cobrancas
   SET portal_token_hash = encode(digest(portal_token, 'sha256'), 'hex')
 WHERE portal_token_hash IS NULL AND portal_token IS NOT NULL;

-- Expiração para os existentes: vencimento + 30 dias.
UPDATE cobrancas
   SET portal_token_expires_at = (vencimento + INTERVAL '30 days')::timestamptz
 WHERE portal_token_expires_at IS NULL;

-- Zera o claro: a partir daqui vazamento do banco não entrega link vivo.
ALTER TABLE cobrancas ALTER COLUMN portal_token DROP NOT NULL;
UPDATE cobrancas SET portal_token = NULL WHERE portal_token IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_cobrancas_portal_token_hash
  ON cobrancas (portal_token_hash);

-- Lembretes: novos status + lease do claim + backoff.
ALTER TABLE lembretes ADD COLUMN IF NOT EXISTS claim_expires_at TIMESTAMPTZ;
ALTER TABLE lembretes ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ;

DO $$
BEGIN
  ALTER TABLE lembretes DROP CONSTRAINT IF EXISTS lembretes_status_check;
  ALTER TABLE lembretes ADD CONSTRAINT lembretes_status_check
    CHECK (status IN ('pendente', 'enviando', 'enviado', 'falhou', 'pulado'));
END $$;
