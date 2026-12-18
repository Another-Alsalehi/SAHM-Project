/**
 * Tests for the local-storage encryption verdict.
 *
 * The pure classifier tests always run. The integration tests build real
 * SQLCipher and plaintext databases with SAHM's actual schema and assert the
 * classifier and the headless script agree with reality; they skip (with a
 * reason) when the sqlcipher/sqlite3 CLIs are absent, matching how the backend
 * suite handles a missing database.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  HEADER_BYTES,
  PLAINTEXT_HEADER_HEX,
  SQLITE_PLAINTEXT_MAGIC,
  classifyHeaderBytes,
  classifyHeaderHex,
  classifyRuntime,
  isProvenEncrypted,
} from "../src/data/encryption";

const magicBytes = () => new Uint8Array(Buffer.from(SQLITE_PLAINTEXT_MAGIC, "binary"));

describe("encryption header classifier", () => {
  it("the published plaintext magic string and its hex form agree", () => {
    assert.equal(SQLITE_PLAINTEXT_MAGIC.length, HEADER_BYTES);
    assert.equal(Buffer.from(SQLITE_PLAINTEXT_MAGIC, "binary").toString("hex"), PLAINTEXT_HEADER_HEX);
  });

  it("recognises a plaintext header from bytes and from hex", () => {
    assert.equal(classifyHeaderBytes(magicBytes()).state, "plaintext");
    assert.equal(classifyHeaderHex(PLAINTEXT_HEADER_HEX).state, "plaintext");
    assert.equal(classifyHeaderHex(PLAINTEXT_HEADER_HEX.toUpperCase()).state, "plaintext");
  });

  it("treats a random header as encrypted", () => {
    const salt = new Uint8Array(HEADER_BYTES).map((_, i) => (i * 37 + 11) % 256);
    assert.equal(classifyHeaderBytes(salt).state, "encrypted");
  });

  it("ignores anything past the first 16 bytes", () => {
    // A plaintext file whose later pages happen to look random is still plaintext.
    const buf = new Uint8Array(64);
    buf.set(magicBytes(), 0);
    buf.fill(0xab, HEADER_BYTES);
    assert.equal(classifyHeaderBytes(buf).state, "plaintext");
  });

  it("does not guess from a file that is empty or too short", () => {
    assert.equal(classifyHeaderBytes(new Uint8Array(0)).state, "empty");
    assert.equal(classifyHeaderBytes(magicBytes().subarray(0, 8)).state, "empty");
    assert.equal(classifyHeaderHex("").state, "empty");
  });

  it("reports unknown rather than a verdict when there is no header at all", () => {
    assert.equal(classifyHeaderBytes(null).state, "unknown");
    assert.equal(classifyHeaderHex(undefined).state, "unknown");
    assert.equal(classifyHeaderHex("not-hex-at-all").state, "unknown");
  });

  it("only 'encrypted' counts as proof", () => {
    assert.equal(isProvenEncrypted("encrypted"), true);
    for (const state of ["plaintext", "empty", "unknown", "unsupported"] as const) {
      assert.equal(isProvenEncrypted(state), false);
    }
  });
});

describe("runtime verdict (what the app can observe)", () => {
  it("a missing cipher_version means SQLCipher is not linked at all", () => {
    for (const v of [null, undefined, ""]) {
      const e = classifyRuntime(v, null);
      assert.equal(e.state, "unsupported");
      assert.match(e.detail, /development build/);
    }
  });

  it("cipher_version alone is NOT accepted as proof of encryption", () => {
    // The regression this module exists for: SQLCipher reports a version for a
    // plaintext file, and the old check trusted exactly that.
    const e = classifyRuntime("4.5.6 community", PLAINTEXT_HEADER_HEX);
    assert.equal(e.state, "plaintext");
    assert.equal(isProvenEncrypted(e.state), false);
  });

  it("a real salt alongside a linked SQLCipher is proof", () => {
    const e = classifyRuntime("4.5.6 community", "a2c8f4e1a74bb390fbed0a0c26c84b51");
    assert.equal(e.state, "encrypted");
    assert.equal(isProvenEncrypted(e.state), true);
  });

  it("a linked SQLCipher with no salt is reported as unverified, not as encrypted", () => {
    const e = classifyRuntime("4.5.6 community", null);
    assert.equal(e.state, "unknown");
    assert.equal(isProvenEncrypted(e.state), false);
    assert.match(e.detail, /not verified/);
  });
});

// --- Integration against real SQLCipher output -------------------------------

const has = (bin: string) => !spawnSync(bin, ["-version"], { encoding: "utf8" }).error;
const missing = [!has("sqlcipher") && "sqlcipher", !has("sqlite3") && "sqlite3"].filter(Boolean) as string[];
const skipCli = missing.length ? `missing CLI: ${missing.join(", ")}` : false;

/** SAHM's real schema, so the plaintext-marker check is exercised against actual table names. */
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY, hazard_type TEXT NOT NULL, latitude REAL, longitude REAL,
    accuracy_m REAL, battery INTEGER, description TEXT, created_at TEXT NOT NULL,
    delivery TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
    next_attempt_at INTEGER, sent_at TEXT, received_at TEXT, server_status TEXT
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  INSERT INTO reports (id, hazard_type, created_at, delivery)
    VALUES ('11111111-1111-4111-8111-111111111111', 'flood', '2026-10-03T12:00:00Z', 'queued');
`;

const SQLCIPHER_CASES = [
  "an encrypted database is classified as encrypted",
  "a plaintext database is classified as plaintext",
  "the encrypted file leaks neither the schema nor the report payload",
  "the headless script exits 0 for the encrypted file and 1 for the plaintext one",
  "SQLCipher reports a cipher_version for the PLAINTEXT file too",
] as const;

describe("real SQLCipher files", () => {
  // Per-it skip (not describe-level): node:test's describe skip omits children from
  // the summary entirely (skipped stays 0). These five must always appear.
  if (skipCli) {
    console.warn(
      `\nWARNING: ${SQLCIPHER_CASES.length} SQLCipher integration tests skipped — ${skipCli}.\n` +
        `Install the sqlcipher and sqlite3 CLIs and re-run before the final evaluation.\n`,
    );
    for (const name of SQLCIPHER_CASES) {
      it(name, { skip: skipCli }, () => {
        assert.fail("unreachable while skipped");
      });
    }
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), "sahm-enc-"));
  const encPath = join(dir, "enc.db");
  const plainPath = join(dir, "plain.db");
  // The same raw-hex-key form that src/data/db.ts uses.
  const key = execFileSync("openssl", ["rand", "-hex", "32"], { encoding: "utf8" }).trim();

  execFileSync("sqlcipher", [encPath, `PRAGMA key = "x'${key}'"; ${SCHEMA}`], { encoding: "utf8" });
  execFileSync("sqlite3", [plainPath, SCHEMA], { encoding: "utf8" });

  it("an encrypted database is classified as encrypted", () => {
    const e = classifyHeaderBytes(new Uint8Array(readFileSync(encPath)));
    assert.equal(e.state, "encrypted");
    assert.notEqual(e.headerHex, PLAINTEXT_HEADER_HEX);
  });

  it("a plaintext database is classified as plaintext", () => {
    const e = classifyHeaderBytes(new Uint8Array(readFileSync(plainPath)));
    assert.equal(e.state, "plaintext");
    assert.equal(e.headerHex, PLAINTEXT_HEADER_HEX);
  });

  it("the encrypted file leaks neither the schema nor the report payload", () => {
    const raw = readFileSync(encPath).toString("binary");
    for (const marker of ["reports", "hazard_type", "next_attempt_at", "settings", "flood"]) {
      assert.ok(!raw.includes(marker), `encrypted file leaked "${marker}"`);
    }
    // Same markers must be trivially greppable in the plaintext file, proving
    // the check would actually catch a regression.
    const plain = readFileSync(plainPath).toString("binary");
    for (const marker of ["reports", "hazard_type", "flood"]) {
      assert.ok(plain.includes(marker), `plaintext file unexpectedly hid "${marker}"`);
    }
  });

  it("the headless script exits 0 for the encrypted file and 1 for the plaintext one", () => {
    const run = (file: string) =>
      spawnSync("node", ["--import", "tsx", join(import.meta.dirname, "..", "tools", "verify-encryption.ts"), "--file", file], {
        encoding: "utf8",
      });

    const ok = run(encPath);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /RESULT: ENCRYPTED/);

    const bad = run(plainPath);
    assert.equal(bad.status, 1, bad.stdout + bad.stderr);
    assert.match(bad.stdout, /RESULT: NOT ENCRYPTED/);
  });

  it("SQLCipher reports a cipher_version for the PLAINTEXT file too", () => {
    // The concrete reason the previous indicator could not be trusted.
    const out = execFileSync("sqlcipher", [plainPath, "PRAGMA cipher_version;"], { encoding: "utf8" });
    assert.match(out.trim(), /^\d+\.\d+/);
  });
});
