-- Lets the "latest resolve event per report" lookup (resolved layer on the map) avoid scanning the whole audit log.
CREATE INDEX IF NOT EXISTS idx_audit_report_created ON sahm_audit_events (report_id, created_at DESC) WHERE report_id IS NOT NULL;
