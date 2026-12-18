import type { Ack } from "../core/sender";
import type { ReportStore } from "../core/sync";
import type { DeliveryState, HazardType, LocalReport, ServerStatus } from "../core/types";

/** Minimal async SQL surface used by the repos (native SQLite or web memory). */
export type AppSqlDb = {
  // Native expo-sqlite overloads accept bind arrays or variadic args; keep this loose.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  runAsync: (sql: string, ...args: any[]) => Promise<unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getFirstAsync: <T extends object>(sql: string, ...args: any[]) => Promise<T | null>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getAllAsync: <T extends object>(sql: string, ...args: any[]) => Promise<T[]>;
};

interface Row {
  id: string;
  hazard_type: string;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  battery: number | null;
  description: string | null;
  created_at: string;
  delivery: string;
  attempts: number;
  last_error: string | null;
  next_attempt_at: number | null;
  sent_at: string | null;
  received_at: string | null;
  server_status: string | null;
  location_source: string | null;
}

const fromRow = (r: Row): LocalReport => ({
  id: r.id,
  hazardType: r.hazard_type as HazardType,
  latitude: r.latitude,
  longitude: r.longitude,
  accuracyM: r.accuracy_m,
  locationSource: r.location_source === "manual" ? "manual" : "gps",
  battery: r.battery,
  description: r.description,
  createdAt: r.created_at,
  delivery: r.delivery as DeliveryState,
  attempts: r.attempts,
  lastError: r.last_error,
  nextAttemptAt: r.next_attempt_at,
  sentAt: r.sent_at,
  receivedAt: r.received_at,
  serverStatus: r.server_status as ServerStatus | null,
});

export class SqliteReportStore implements ReportStore {
  constructor(private readonly db: AppSqlDb) {}

  async insert(r: LocalReport): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO reports (id, hazard_type, latitude, longitude, accuracy_m, location_source, battery, description, created_at, delivery, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0)`,
      [r.id, r.hazardType, r.latitude, r.longitude, r.accuracyM, r.locationSource, r.battery, r.description, r.createdAt],
    );
  }

  async listAll(): Promise<LocalReport[]> {
    return (await this.db.getAllAsync<Row>("SELECT * FROM reports ORDER BY created_at DESC")).map(fromRow);
  }

  async get(id: string): Promise<LocalReport | null> {
    const row = await this.db.getFirstAsync<Row>("SELECT * FROM reports WHERE id = ?", [id]);
    return row ? fromRow(row) : null;
  }

  async listQueued(): Promise<LocalReport[]> {
    return (await this.db.getAllAsync<Row>("SELECT * FROM reports WHERE delivery = 'queued' ORDER BY created_at ASC")).map(fromRow);
  }

  async markSent(id: string, ack: Ack, sentAtIso: string): Promise<void> {
    await this.db.runAsync(
      "UPDATE reports SET delivery = 'sent', sent_at = ?, received_at = ?, server_status = ?, last_error = NULL, next_attempt_at = NULL WHERE id = ?",
      [sentAtIso, ack.receivedAt, ack.status, id],
    );
  }

  async markRetry(id: string, error: string, nextAttemptAt: number): Promise<void> {
    await this.db.runAsync("UPDATE reports SET attempts = attempts + 1, last_error = ?, next_attempt_at = ? WHERE id = ?", [error, nextAttemptAt, id]);
  }

  async markRejected(id: string, error: string): Promise<void> {
    await this.db.runAsync("UPDATE reports SET delivery = 'rejected', attempts = attempts + 1, last_error = ? WHERE id = ?", [error, id]);
  }

  /** User pressed "try again" on a rejected report. */
  async requeue(id: string): Promise<void> {
    await this.db.runAsync("UPDATE reports SET delivery = 'queued', next_attempt_at = NULL, last_error = NULL WHERE id = ? AND delivery = 'rejected'", [id]);
  }

  async setServerStatus(id: string, status: ServerStatus): Promise<void> {
    await this.db.runAsync("UPDATE reports SET server_status = ? WHERE id = ? AND delivery = 'sent'", [status, id]);
  }
}

export class SettingsRepo {
  constructor(private readonly db: AppSqlDb) {}
  async get(key: string): Promise<string | null> {
    return (await this.db.getFirstAsync<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]))?.value ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    await this.db.runAsync("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, value]);
  }
}
