import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import { classifyRuntime, isProvenEncrypted, type EncryptionEvidence } from "./encryption";

const DB_NAME = "sahm.db";
const KEY_NAME = "sahm.db.key";

export interface Database {
  db: SQLite.SQLiteDatabase;
  /**
   * true only when the file header proves the database on disk is encrypted.
   * `PRAGMA cipher_version` is NOT sufficient — it reports a version even for a
   * plaintext file. See encryption.ts.
   */
  encrypted: boolean;
  /** The full verdict, including the header bytes it was based on, for the Settings screen and logs. */
  encryption: EncryptionEvidence;
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

async function getOrCreateKey(): Promise<string> {
  const existing = await SecureStore.getItemAsync(KEY_NAME);
  if (existing) return existing;
  const key = toHex(await Crypto.getRandomBytesAsync(32));
  await SecureStore.setItemAsync(KEY_NAME, key, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY });
  return key;
}

const SCHEMA_V1 = `
  CREATE TABLE IF NOT EXISTS reports (
    id              TEXT PRIMARY KEY,
    hazard_type     TEXT NOT NULL,
    latitude        REAL,
    longitude       REAL,
    accuracy_m      REAL,
    battery         INTEGER,
    description     TEXT,
    created_at      TEXT NOT NULL,
    delivery        TEXT NOT NULL,
    attempts        INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,
    next_attempt_at INTEGER,
    sent_at         TEXT,
    received_at     TEXT,
    server_status   TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_reports_delivery ON reports (delivery, created_at);
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

async function openAndPrepare(): Promise<Database> {
  const key = await getOrCreateKey();
  const db = await SQLite.openDatabaseAsync(DB_NAME);
  // With SQLCipher this unlocks/creates the encrypted file. On plain SQLite (Expo Go) it is ignored.
  await db.execAsync(`PRAGMA key = "x'${key}'";`);
  // Forces the key to be checked: throws "file is not a database" if the key is wrong.
  const cipher = await db.getFirstAsync<{ cipher_version: string }>("PRAGMA cipher_version;");
  await db.execAsync("PRAGMA journal_mode = WAL;");
  const version = (await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version;"))?.user_version ?? 0;
  if (version < 1) {
    await db.execAsync(SCHEMA_V1);
    await db.execAsync("PRAGMA user_version = 1;");
  }
  if (version < 2) {
    await db.execAsync("ALTER TABLE reports ADD COLUMN location_source TEXT NOT NULL DEFAULT 'gps';");
    await db.execAsync("PRAGMA user_version = 2;");
  }

  // Read the verdict only after the schema exists: on a brand-new database the
  // file has no header until something has actually been written to it.
  const salt = await db.getFirstAsync<{ cipher_salt: string }>("PRAGMA cipher_salt;").catch(() => null);
  const encryption = classifyRuntime(cipher?.cipher_version, salt?.cipher_salt);
  return { db, encrypted: isProvenEncrypted(encryption.state), encryption };
}

export async function openDatabase(): Promise<Database> {
  try {
    return await openAndPrepare();
  } catch {
    // Unreadable file (e.g. an old unencrypted DB after enabling SQLCipher, or a lost key after a restore).
    // Starting fresh is the only safe option; reports already sent live on the server.
    await SQLite.deleteDatabaseAsync(DB_NAME).catch(() => {});
    return openAndPrepare();
  }
}
