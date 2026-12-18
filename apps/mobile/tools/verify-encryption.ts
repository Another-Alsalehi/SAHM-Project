/**
 * Headless verification that SAHM's local report queue is really encrypted on a device.
 *
 *   npm run verify:encryption                     # pull from a connected device/emulator
 *   npm run verify:encryption -- --file some.db    # verify a database file already on disk
 *
 * This checks the database from *outside* the app, so it cannot be fooled by the
 * app's own reporting. `PRAGMA cipher_version` is not evidence: SQLCipher returns
 * a version string for a plaintext file too, and will open and serve it happily.
 * The only proof is what is actually written to disk.
 *
 * Four independent checks, every one of which must pass:
 *   1. the 16-byte file header is not the plaintext SQLite magic string
 *   2. the stock sqlite3 client cannot open the file
 *   3. no known plaintext marker appears anywhere in the raw bytes
 *   4. the file is large enough to actually contain the schema
 *
 * Exits non-zero if any check fails or if the verdict cannot be established, so
 * this is usable as a release gate rather than something to read and interpret.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  HEADER_BYTES,
  PLAINTEXT_HEADER_HEX,
  SQLITE_PLAINTEXT_MAGIC,
  classifyHeaderBytes,
} from "../src/data/encryption";

const ANDROID_PACKAGE = "om.edu.squ.sahm";
const DB_NAME = "sahm.db";
/** expo-sqlite stores databases under the app's files/SQLite directory. */
const DEVICE_DB_PATH = `/data/data/${ANDROID_PACKAGE}/files/SQLite/${DB_NAME}`;

/**
 * Strings that must never be readable in an encrypted file. Table and column
 * names live in the SQLite schema page, so they are the most reliable markers:
 * they are present in any non-empty plaintext database of ours.
 */
const PLAINTEXT_MARKERS = ["reports", "hazard_type", "next_attempt_at", "settings", "sqlite_"];

const { values } = parseArgs({
  options: {
    file: { type: "string" },
    package: { type: "string", default: ANDROID_PACKAGE },
    serial: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});

interface Check {
  name: string
  passed: boolean | null; // null = could not be determined
  detail: string;
}

const checks: Check[] = [];
const add = (name: string, passed: boolean | null, detail: string) => checks.push({ name, passed, detail });

function adb(args: string[]): string {
  const serial = values.serial ? ["-s", values.serial] : [];
  return execFileSync("adb", [...serial, ...args], { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }).toString(
    "binary",
  );
}

/**
 * Pulls the database without root. `run-as` works on any debuggable build,
 * which a development build is; `exec-out` keeps the bytes binary-clean.
 */
function pullFromDevice(pkg: string): Buffer {
  try {
    execFileSync("adb", ["start-server"], { stdio: "ignore" });
  } catch {
    throw new Error("adb not found on PATH. Install Android platform-tools.");
  }

  const devices = adb(["devices"])
    .split("\n")
    .slice(1)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("*"));
  if (devices.length === 0) throw new Error("No device or emulator connected (`adb devices` is empty).");
  console.log(`device: ${devices[0]}`);

  const path = `/data/data/${pkg}/files/SQLite/${DB_NAME}`;
  const probe = spawnSync("adb", [...(values.serial ? ["-s", values.serial] : []), "shell", "run-as", pkg, "ls", path], {
    encoding: "utf8",
  });
  if (probe.status !== 0 || /No such file|not debuggable|unknown package|Permission denied/i.test(probe.stdout + probe.stderr)) {
    throw new Error(
      `Cannot read ${path} via run-as.\n` +
        `  - Is the development build installed? (Expo Go stores under host.exp.exponent, not ${pkg})\n` +
        `  - Has a report been submitted yet, so the database exists?\n` +
        `  - A release build is not debuggable; run-as only works on a debug/development build.\n` +
        `  adb said: ${(probe.stdout + probe.stderr).trim().slice(0, 300)}`,
    );
  }

  const out = spawnSync(
    "adb",
    [...(values.serial ? ["-s", values.serial] : []), "exec-out", "run-as", pkg, "cat", path],
    { maxBuffer: 256 * 1024 * 1024 },
  );
  if (out.status !== 0 || !out.stdout?.length) {
    throw new Error(`Failed to read the database off the device: ${out.stderr?.toString().slice(0, 300)}`);
  }
  return out.stdout;
}

function sqlite3CanRead(path: string): boolean | null {
  const probe = spawnSync("sqlite3", [path, "SELECT count(*) FROM sqlite_master;"], { encoding: "utf8" });
  if (probe.error) return null; // sqlite3 not installed — check skipped, not passed
  return probe.status === 0 && !/not a database|encrypted/i.test(probe.stdout + probe.stderr);
}

function main(): number {
  let bytes: Buffer;
  let source: string;

  if (values.file) {
    if (!existsSync(values.file)) {
      console.error(`no such file: ${values.file}`);
      return 2;
    }
    bytes = readFileSync(values.file);
    source = values.file;
  } else {
    try {
      bytes = pullFromDevice(values.package!);
    } catch (err) {
      console.error(`\n${(err as Error).message}\n`);
      return 2;
    }
    source = `${values.package}:${DEVICE_DB_PATH}`;
  }

  console.log(`source  : ${source}`);
  console.log(`size    : ${bytes.length} bytes`);

  // 1. Header.
  const evidence = classifyHeaderBytes(new Uint8Array(bytes));
  console.log(`header  : ${evidence.headerHex ?? "(none)"}`);
  console.log(`verdict : ${evidence.state} — ${evidence.detail}\n`);
  add(
    "header is not the plaintext SQLite magic string",
    evidence.state === "encrypted" ? true : evidence.state === "empty" ? null : false,
    evidence.state === "encrypted"
      ? "random salt"
      : evidence.state === "plaintext"
        ? `equals ${PLAINTEXT_HEADER_HEX} ("${SQLITE_PLAINTEXT_MAGIC.replace("\u0000", "\\0")}")`
        : evidence.detail,
  );

  // 2. The stock sqlite3 client must not be able to open it.
  const tmpPath = join(tmpdir(), `sahm-verify-${process.pid}.db`);
  writeFileSync(tmpPath, bytes);
  const readable = sqlite3CanRead(tmpPath);
  add(
    "stock sqlite3 cannot open the file",
    readable === null ? null : !readable,
    readable === null ? "sqlite3 not installed; check skipped" : readable ? "sqlite3 opened it and listed the schema" : "sqlite3 reports 'file is not a database'",
  );

  // 3. No plaintext schema markers anywhere in the raw bytes.
  const haystack = bytes.toString("binary");
  const leaked = PLAINTEXT_MARKERS.filter((m) => haystack.includes(m));
  add(
    "no plaintext schema markers in the raw bytes",
    leaked.length === 0,
    leaked.length ? `found: ${leaked.join(", ")}` : `checked ${PLAINTEXT_MARKERS.length} markers`,
  );

  // 4. Sanity: an encrypted file still has to contain the schema.
  add(
    "file is large enough to hold the schema",
    bytes.length >= HEADER_BYTES * 2 ? bytes.length >= 4096 : null,
    `${bytes.length} bytes`,
  );

  const width = Math.max(...checks.map((c) => c.name.length));
  for (const c of checks) {
    const mark = c.passed === true ? "PASS" : c.passed === false ? "FAIL" : "SKIP";
    console.log(`  [${mark}] ${c.name.padEnd(width)}  ${c.detail}`);
  }

  if (!values.keep) {
    try {
      execFileSync("rm", ["-f", tmpPath]);
    } catch {
      /* best effort */
    }
  } else {
    console.log(`\nkept copy: ${tmpPath}`);
  }

  const failed = checks.filter((c) => c.passed === false);
  const skipped = checks.filter((c) => c.passed === null);

  console.log();
  if (failed.length) {
    console.log(`RESULT: NOT ENCRYPTED — ${failed.length} check(s) failed.`);
    if (evidence.state === "plaintext") {
      console.log(
        "\nThe queue is stored in the clear. Likely causes:\n" +
          "  - running in Expo Go, which has plain SQLite regardless of app.config.ts\n" +
          '  - the ["expo-sqlite", { "useSQLCipher": true }] plugin did not take effect; re-run prebuild\n' +
          "  - a database created before SQLCipher was enabled was reused",
      );
    }
    return 1;
  }
  if (skipped.length) {
    console.log(`RESULT: INCONCLUSIVE — ${skipped.length} check(s) could not be run.`);
    return 3;
  }
  console.log(`RESULT: ENCRYPTED — all ${checks.length} checks passed.`);
  return 0;
}

process.exit(main());
