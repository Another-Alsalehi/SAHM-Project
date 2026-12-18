-- Shared id for audit rows written by one group action (resolve / reopen cluster).
-- NULL for every earlier row and for single-report actions that are not part of a batch.
ALTER TABLE sahm_audit_events
  ADD COLUMN IF NOT EXISTS batch_id text;

CREATE INDEX IF NOT EXISTS idx_audit_batch ON sahm_audit_events (batch_id) WHERE batch_id IS NOT NULL;
