CREATE TABLE IF NOT EXISTS sahm_reports (
  id                   text PRIMARY KEY,
  local_id             text NOT NULL UNIQUE,
  hazard_type          text NOT NULL,
  latitude             double precision,
  longitude            double precision,
  location_accuracy_m  real,
  battery              integer CHECK (battery IS NULL OR (battery BETWEEN 0 AND 100)),
  description          text,
  created_at           timestamptz NOT NULL,
  received_at          timestamptz NOT NULL,
  queued               boolean NOT NULL DEFAULT false,
  status               text NOT NULL DEFAULT 'new'
                       CHECK (status IN ('new','acknowledged','dispatched','resolved')),
  priority             text NOT NULL CHECK (priority IN ('critical','high','medium','low')),
  system_priority      text NOT NULL CHECK (system_priority IN ('critical','high','medium','low')),
  overridden           boolean NOT NULL DEFAULT false,
  override_reason      text,
  overridden_by        text,
  score                integer NOT NULL,
  breakdown            jsonb NOT NULL,
  explanation          text NOT NULL,
  cluster_id           text NOT NULL,
  cluster_size         integer NOT NULL DEFAULT 1,
  weather              text NOT NULL,
  weather_escalation   integer NOT NULL DEFAULT 0,
  nearest_facility     text,
  facility_distance_km real,
  arabic_signals       text[] NOT NULL DEFAULT '{}',
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_reports_hazard_created ON sahm_reports (hazard_type, created_at);
CREATE INDEX IF NOT EXISTS idx_reports_cluster ON sahm_reports (cluster_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON sahm_reports (status);

CREATE TABLE IF NOT EXISTS sahm_audit_events (
  id         text PRIMARY KEY,
  action     text NOT NULL,
  report_id  text,
  actor      text NOT NULL,
  detail     text NOT NULL,
  metadata   jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON sahm_audit_events (created_at DESC);

CREATE TABLE IF NOT EXISTS sahm_responders (
  id            text PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'responder' CHECK (role IN ('responder','admin')),
  created_at    timestamptz NOT NULL
);
