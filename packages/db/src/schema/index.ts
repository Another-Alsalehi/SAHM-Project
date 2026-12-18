import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export type ScoreBreakdown = {
  hazard: number;
  weather: number;
  battery: number;
  cluster: number;
  text: number;
  /** Injury text bonus (INJURY_TEXT_POINTS). Missing on rows stored before this field existed — treat as 0. */
  injury?: number;
  /** Nearest-relevant-facility distance points. Missing on rows stored before this factor — treat as 0. */
  facility?: number;
  meta: {
    hazardType: string;
    weatherLabel: string;
    signals: string[];
    facilityKm?: number;
    facilityKind?: string;
    facilityReason?: string;
    locationReason?: string;
    clusterReason?: string;
    /** Keyword that triggered the injury bonus, for the explanation line. */
    injuryKeyword?: string;
  };
};

export const reportsTable = pgTable("sahm_reports", {
  id: text("id").primaryKey(),
  localId: text("local_id").notNull().unique(),
  hazardType: text("hazard_type").notNull(),
  // Nullable on purpose: a report without a GPS fix must still be accepted.
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  locationAccuracyM: real("location_accuracy_m"),
  /** "gps" | "manual". Default gps for rows stored before this column existed. */
  locationSource: text("location_source").notNull().default("gps"),
  // Nullable on purpose: "unknown battery" is not the same as "0%".
  battery: integer("battery"),
  description: text("description"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  queued: boolean("queued").notNull().default(false),
  status: text("status").notNull().default("new"),
  priority: text("priority").notNull(),
  systemPriority: text("system_priority").notNull(),
  overridden: boolean("overridden").notNull().default(false),
  overrideReason: text("override_reason"),
  overriddenBy: text("overridden_by"),
  score: integer("score").notNull(),
  breakdown: jsonb("breakdown").$type<ScoreBreakdown>().notNull(),
  explanation: text("explanation").notNull(),
  clusterId: text("cluster_id").notNull(),
  clusterSize: integer("cluster_size").notNull().default(1),
  weather: text("weather").notNull(),
  weatherEscalation: integer("weather_escalation").notNull().default(0),
  nearestFacility: text("nearest_facility"),
  facilityDistanceKm: real("facility_distance_km"),
  arabicSignals: text("arabic_signals").array().notNull().default([]),
});

export const auditEventsTable = pgTable("sahm_audit_events", {
  id: text("id").primaryKey(),
  action: text("action").notNull(),
  reportId: text("report_id"),
  actor: text("actor").notNull(),
  detail: text("detail").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  /** Shared by every row written by one group action (migration 0003). Null otherwise. */
  batchId: text("batch_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const respondersTable = pgTable("sahm_responders", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: text("role").notNull().default("responder"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export type Report = typeof reportsTable.$inferSelect;
export type NewReport = typeof reportsTable.$inferInsert;
export type AuditEvent = typeof auditEventsTable.$inferSelect;
export type Responder = typeof respondersTable.$inferSelect;
