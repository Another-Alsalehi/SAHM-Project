-- Optional location source: gps (default, including every old row) or manual (map pick).
ALTER TABLE sahm_reports
  ADD COLUMN IF NOT EXISTS location_source text NOT NULL DEFAULT 'gps';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sahm_reports_location_source_check'
  ) THEN
    ALTER TABLE sahm_reports
      ADD CONSTRAINT sahm_reports_location_source_check
      CHECK (location_source IN ('gps', 'manual'));
  END IF;
END $$;
