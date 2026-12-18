/**
 * Evidence-based detection of whether the local report queue is really encrypted.
 *
 * Why this module exists: `PRAGMA cipher_version` only tells you that the
 * SQLCipher *library* is linked. It returns a version string even for a
 * completely plaintext database, and SQLCipher will happily open and serve that
 * plaintext file. Trusting it means the Settings screen can show "encrypted ✓"
 * over a database that anyone with the file can read — the kind of comfortable
 * fiction this project's data-honesty rules exist to prevent.
 *
 * The only trustworthy evidence is the first 16 bytes of the database file:
 *
 *   plaintext SQLite : "SQLite format 3\0"
 *   SQLCipher        : 16 bytes of random salt
 *
 * Those bytes are reachable two ways, and both are used so the in-app indicator
 * and the headless verification script agree by construction:
 *
 *   in-app   : `PRAGMA cipher_salt` — SQLCipher reports the file's first 16
 *              bytes as the salt, so on a plaintext file it returns exactly the
 *              hex of the magic string below
 *   headless : read the bytes off the device and inspect them directly
 *              (apps/mobile/tools/verify-encryption.ts)
 *
 * Deliberately free of react-native and expo imports so it runs under plain
 * node and is covered by the unit tests.
 */

/** The 16-byte header every unencrypted SQLite file starts with. */
export const SQLITE_PLAINTEXT_MAGIC = "SQLite format 3\u0000";

/** The same 16 bytes as lowercase hex, which is what `PRAGMA cipher_salt` returns for a plaintext file. */
export const PLAINTEXT_HEADER_HEX = "53514c69746520666f726d6174203300";

export const HEADER_BYTES = 16;

export type EncryptionState =
  /** Header is random: the file is a real SQLCipher database. */
  | "encrypted"
  /** Header is the SQLite magic string: the file is readable by anyone. */
  | "plaintext"
  /** No file yet, or fewer than 16 bytes: nothing has been written, so nothing is proven. */
  | "empty"
  /** SQLCipher is not linked at all, so encryption cannot be active (Expo Go). */
  | "unsupported"
  /** The header could not be obtained; report the uncertainty rather than guessing. */
  | "unknown";

export interface EncryptionEvidence {
  state: EncryptionState;
  /** The first 16 bytes as hex, so the verdict can always be re-checked by hand. */
  headerHex: string | null;
  /** One-line justification, suitable for a log line or a report appendix. */
  detail: string;
}

/** True only for a state that positively proves the file on disk is encrypted. */
export const isProvenEncrypted = (state: EncryptionState): boolean => state === "encrypted";

const HEX = /^[0-9a-f]*$/;

export function classifyHeaderHex(hex: string | null | undefined): EncryptionEvidence {
  if (hex == null) {
    return { state: "unknown", headerHex: null, detail: "No header available; encryption not verified." };
  }

  const normalised = hex.trim().toLowerCase().replace(/^0x/, "");
  if (normalised === "") {
    return {
      state: "empty",
      headerHex: "",
      detail: "Database file is empty or not yet created; nothing is stored, so nothing is proven.",
    };
  }
  if (!HEX.test(normalised)) {
    return { state: "unknown", headerHex: hex, detail: `Header is not hex: ${hex.slice(0, 40)}` };
  }
  if (normalised.length < HEADER_BYTES * 2) {
    return {
      state: "empty",
      headerHex: normalised,
      detail: `Only ${normalised.length / 2} byte(s) written; too short to classify.`,
    };
  }

  const header = normalised.slice(0, HEADER_BYTES * 2);
  if (header === PLAINTEXT_HEADER_HEX) {
    return {
      state: "plaintext",
      headerHex: header,
      detail: 'Header is "SQLite format 3" — the queue is NOT encrypted and can be read by anyone with the file.',
    };
  }
  return {
    state: "encrypted",
    headerHex: header,
    detail: "Header is random salt, not the SQLite magic string — the file is an encrypted SQLCipher database.",
  };
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export function classifyHeaderBytes(bytes: Uint8Array | null | undefined): EncryptionEvidence {
  if (bytes == null) return classifyHeaderHex(null);
  return classifyHeaderHex(toHex(bytes.subarray(0, HEADER_BYTES)));
}

/**
 * Combines what the running app can observe into a single verdict.
 *
 * `cipherVersion` absent means the build has plain SQLite (Expo Go), so
 * encryption is impossible regardless of what else is reported. When SQLCipher
 * *is* linked, only the salt decides, because the version string is reported
 * identically for encrypted and plaintext files.
 */
export function classifyRuntime(
  cipherVersion: string | null | undefined,
  cipherSalt: string | null | undefined,
): EncryptionEvidence {
  if (!cipherVersion?.trim()) {
    return {
      state: "unsupported",
      headerHex: null,
      detail: "SQLCipher is not linked in this build (Expo Go uses plain SQLite). Use a development build.",
    };
  }
  const evidence = classifyHeaderHex(cipherSalt);
  if (evidence.state === "unknown") {
    return {
      ...evidence,
      detail: `SQLCipher ${cipherVersion.trim()} is linked but PRAGMA cipher_salt returned nothing; encryption not verified.`,
    };
  }
  return evidence;
}
