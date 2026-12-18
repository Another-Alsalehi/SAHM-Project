/**
 * In-memory store for the Expo web Annotate preview only.
 * Native builds keep using `db.ts` (SQLCipher). Do not ship this as production storage.
 */
import type { EncryptionEvidence } from "./encryption";

type SqlValue = string | number | null;
type ReportRow = {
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
  location_source: string;
};

export interface Database {
  db: MemorySqlite;
  encrypted: boolean;
  encryption: EncryptionEvidence;
}

class MemorySqlite {
  private reports: ReportRow[] = [];
  private settings = new Map<string, string>();

  async execAsync(_sql: string): Promise<void> {
    // Schema / PRAGMA are no-ops on the web preview store.
  }

  async runAsync(sql: string, params: SqlValue[] = []): Promise<{ changes: number; lastInsertRowId: number }> {
    const normalized = sql.replace(/\s+/g, " ").trim();

    if (/^INSERT INTO reports/i.test(normalized)) {
      const [id, hazardType, latitude, longitude, accuracyM, locationSource, battery, description, createdAt] = params;
      this.reports.unshift({
        id: String(id),
        hazard_type: String(hazardType),
        latitude: latitude == null ? null : Number(latitude),
        longitude: longitude == null ? null : Number(longitude),
        accuracy_m: accuracyM == null ? null : Number(accuracyM),
        location_source: String(locationSource ?? "gps"),
        battery: battery == null ? null : Number(battery),
        description: description == null ? null : String(description),
        created_at: String(createdAt),
        delivery: "queued",
        attempts: 0,
        last_error: null,
        next_attempt_at: null,
        sent_at: null,
        received_at: null,
        server_status: null,
      });
      return { changes: 1, lastInsertRowId: 0 };
    }

    if (/^UPDATE reports SET delivery = 'sent'/i.test(normalized)) {
      const [sentAt, receivedAt, status, id] = params;
      const row = this.reports.find((r) => r.id === id);
      if (row) {
        row.delivery = "sent";
        row.sent_at = String(sentAt);
        row.received_at = String(receivedAt);
        row.server_status = String(status);
        row.last_error = null;
        row.next_attempt_at = null;
        return { changes: 1, lastInsertRowId: 0 };
      }
      return { changes: 0, lastInsertRowId: 0 };
    }

    if (/^UPDATE reports SET attempts = attempts \+ 1, last_error = \?, next_attempt_at = \?/i.test(normalized)) {
      const [error, nextAttemptAt, id] = params;
      const row = this.reports.find((r) => r.id === id);
      if (row) {
        row.attempts += 1;
        row.last_error = String(error);
        row.next_attempt_at = nextAttemptAt == null ? null : Number(nextAttemptAt);
        return { changes: 1, lastInsertRowId: 0 };
      }
      return { changes: 0, lastInsertRowId: 0 };
    }

    if (/^UPDATE reports SET delivery = 'rejected'/i.test(normalized)) {
      const [error, id] = params;
      const row = this.reports.find((r) => r.id === id);
      if (row) {
        row.delivery = "rejected";
        row.attempts += 1;
        row.last_error = String(error);
        return { changes: 1, lastInsertRowId: 0 };
      }
      return { changes: 0, lastInsertRowId: 0 };
    }

    if (/^UPDATE reports SET delivery = 'queued'/i.test(normalized)) {
      const [id] = params;
      const row = this.reports.find((r) => r.id === id && r.delivery === "rejected");
      if (row) {
        row.delivery = "queued";
        row.next_attempt_at = null;
        row.last_error = null;
        return { changes: 1, lastInsertRowId: 0 };
      }
      return { changes: 0, lastInsertRowId: 0 };
    }

    if (/^UPDATE reports SET server_status = \?/i.test(normalized)) {
      const [status, id] = params;
      const row = this.reports.find((r) => r.id === id && r.delivery === "sent");
      if (row) {
        row.server_status = String(status);
        return { changes: 1, lastInsertRowId: 0 };
      }
      return { changes: 0, lastInsertRowId: 0 };
    }

    if (/^INSERT INTO settings/i.test(normalized)) {
      const [key, value] = params;
      this.settings.set(String(key), String(value));
      return { changes: 1, lastInsertRowId: 0 };
    }

    return { changes: 0, lastInsertRowId: 0 };
  }

  async getFirstAsync<T extends object>(sql: string, params: SqlValue[] = []): Promise<T | null> {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (/SELECT value FROM settings WHERE key = \?/i.test(normalized)) {
      const value = this.settings.get(String(params[0]));
      return (value == null ? null : ({ value } as T));
    }
    if (/SELECT \* FROM reports WHERE id = \?/i.test(normalized)) {
      const row = this.reports.find((r) => r.id === params[0]);
      return (row ?? null) as T | null;
    }
    return null;
  }

  async getAllAsync<T extends object>(sql: string, _params: SqlValue[] = []): Promise<T[]> {
    const normalized = sql.replace(/\s+/g, " ").trim();
    if (/SELECT \* FROM reports WHERE delivery = 'queued'/i.test(normalized)) {
      return this.reports
        .filter((r) => r.delivery === "queued")
        .slice()
        .sort((a, b) => a.created_at.localeCompare(b.created_at)) as unknown as T[];
    }
    if (/SELECT \* FROM reports ORDER BY created_at DESC/i.test(normalized)) {
      return this.reports.slice() as unknown as T[];
    }
    return [];
  }
}

const WEB_ENCRYPTION: EncryptionEvidence = {
  state: "unsupported",
  headerHex: null,
  detail: "Web Annotate preview uses an in-memory store; SQLCipher is native-only.",
};

export async function openDatabase(): Promise<Database> {
  return {
    db: new MemorySqlite(),
    encrypted: false,
    encryption: WEB_ENCRYPTION,
  };
}
