# Local-storage encryption: verification record

Evidence that SAHM's offline report queue is encrypted at rest in a development
build, and that the app reports its own encryption status honestly. Written to
be citable in the project report.

Date of run: 3 October 2026. Reproduce with the commands in each section.

## Summary

| Claim | Status | How it was established |
|---|---|---|
| `useSQLCipher` reaches the native build | **Verified** | `expo.sqlite.useSQLCipher=true` in generated `android/gradle.properties` |
| The Gradle build consumes that flag | **Verified** | `expo-sqlite/android/build.gradle` switches the source dir on it |
| SQLCipher is compiled into the APK | **Verified** | SQLCipher-only pragmas present in `libexpo-sqlite.so` from a real build |
| Plain SQLite cannot read a SQLCipher file | **Verified** | `sqlite3` reports "file is not a database" |
| The encryption indicator was unreliable | **Found and fixed** | `PRAGMA cipher_version` returns a version for a plaintext file |
| The verification script is correct | **Verified** | Exits 0 on real SQLCipher, 1 on real plaintext, in the test suite |
| Production builds reject cleartext HTTP | **Found and fixed** | `.env` leaked `usesCleartextTraffic="true"` into a production manifest |
| Encryption confirmed on a physical phone | **Not done** | Needs a device; emulator would not boot in the build container |

## 1. The configuration chain reaches the native build

`app.config.ts` declares the plugin:

```ts
["expo-sqlite", { useSQLCipher: true }]
```

After `npx expo prebuild --platform android --clean`:

```
$ grep -rn sqlcipher android/
android/gradle.properties:64:expo.sqlite.useSQLCipher=true
```

That property is not decorative. `node_modules/expo-sqlite/android/build.gradle`
reads it and swaps the C source the native module compiles:

```gradle
USE_SQLCIPHER = findProperty('expo.sqlite.useSQLCipher') == 'true'
def SQLITE3_SRC_DIR = new File("${projectDir}/../vendor/sqlite3")
if (ext.USE_SQLCIPHER) {
  SQLITE3_SRC_DIR = new File("${projectDir}/../vendor/sqlcipher")
}
```

Both source trees are vendored, and they are genuinely different builds:

```
$ grep -c cipher_salt node_modules/expo-sqlite/vendor/sqlite3/sqlite3.c    -> 0
$ grep -c cipher_salt node_modules/expo-sqlite/vendor/sqlcipher/sqlite3.c  -> 2
```

## 2. SQLCipher is in the built binary

A real debug APK was assembled (Gradle 9.3.1, compileSdk 36, NDK 27.1.12297006,
`BUILD SUCCESSFUL in 5m 57s`, 92 MB APK). Inspecting the native library it
produced:

```
$ unzip -p app-debug.apk lib/x86_64/libexpo-sqlite.so > libexpo-sqlite.so
$ strings libexpo-sqlite.so | grep -E '^(cipher_salt|cipher_version|PRAGMA cipher)'
cipher_salt
cipher_version
PRAGMA cipher_compatibility = %d;
PRAGMA cipher_default_kdf_iter = %d;
PRAGMA cipher_default_plaintext_header_size = %d;
PRAGMA cipher_hmac_algorithm = %s;
...
```

None of those symbols exist in plain SQLite, and `libcrypto.so` (SQLCipher's
OpenSSL backend) is bundled alongside. The development build therefore contains
SQLCipher, which is exactly what Expo Go does not.

## 3. The previous indicator could not be trusted

The Settings screen derived its status from:

```ts
encrypted: !!cipher?.cipher_version   // PRAGMA cipher_version
```

That is not evidence. Against the SQLCipher 4.5.6 CLI, on a **plaintext**
database:

```
$ sqlite3 plain.db "CREATE TABLE reports(id TEXT PRIMARY KEY);"
$ sqlcipher plain.db "PRAGMA cipher_version;"
4.5.6 community                      <-- reports a version
$ sqlite3 plain.db "SELECT * FROM reports;"
abc                                  <-- yet readable in the clear
```

So a green tick could appear over a database anyone with the file can read. The
indicator now reports five distinct states and only shows a tick when the file
header proves encryption.

### What does count as evidence

```
plaintext SQLite : 53 51 4c 69 74 65 20 66 6f 72 6d 61 74 20 33 00   "SQLite format 3\0"
SQLCipher        : a2 c8 f4 e1 a7 4b b3 90 fb ed 0a 0c 26 c8 4b 51   random salt
```

Reachable in-app without any new dependency, because SQLCipher reports the
file's first 16 bytes as the salt — so on a plaintext file `PRAGMA cipher_salt`
returns precisely the hex of the magic string:

```
$ sqlcipher enc.db   "PRAGMA key = \"x'<hex>'\"; PRAGMA cipher_salt;"
a2c8f4e1a74bb390fbed0a0c26c84b51
$ sqlcipher plain.db "PRAGMA key = \"x'<hex>'\"; PRAGMA cipher_salt;"
53514c69746520666f726d6174203300     <-- hex of "SQLite format 3\0"
```

## 4. The verification script is itself verified

`apps/mobile/tools/verify-encryption.ts` checks the database from outside the
app, so it cannot be fooled by the app's own reporting. Against a real SQLCipher
file:

```
header  : a2c8f4e1a74bb390fbed0a0c26c84b51
verdict : encrypted
  [PASS] header is not the plaintext SQLite magic string  random salt
  [PASS] stock sqlite3 cannot open the file               sqlite3 reports 'file is not a database'
  [PASS] no plaintext schema markers in the raw bytes     checked 5 markers
  [PASS] file is large enough to hold the schema          12288 bytes
RESULT: ENCRYPTED — all 4 checks passed.      (exit 0)
```

Against a real plaintext file with the same schema:

```
verdict : plaintext
  [FAIL] header is not the plaintext SQLite magic string  equals 53514c69...
  [FAIL] stock sqlite3 cannot open the file               sqlite3 opened it and listed the schema
  [FAIL] no plaintext schema markers in the raw bytes     found: reports, sqlite_
RESULT: NOT ENCRYPTED — 3 check(s) failed.    (exit 1)
```

Both directions are asserted in `apps/mobile/tests/encryption.test.ts`, which
builds those two databases with SAHM's actual schema at test time. A detector
that only ever says "encrypted" would pass a one-sided test; this one is pinned
in both directions.

## 5. A production build could emit cleartext HTTP

Found while testing the build configuration, and security-relevant beyond
encryption at rest. `app.config.ts` gates `usesCleartextTraffic` on
`SAHM_ALLOW_CLEARTEXT`, with the comment "Never set this for a production
build". But Expo loads `.env` on **every** build, and only an explicitly set
environment variable overrides it:

```
# apps/mobile/.env contains SAHM_ALLOW_CLEARTEXT=true for LAN development
$ env -u SAHM_ALLOW_CLEARTEXT npx expo prebuild --platform android --clean
$ grep -o 'usesCleartextTraffic="[a-z]*"' android/app/src/main/AndroidManifest.xml
usesCleartextTraffic="true"          <-- leaked into a production-style build

# with no .env present
usesCleartextTraffic="false"
```

Mitigated two ways: `eas.json` pins `SAHM_ALLOW_CLEARTEXT=false` on the
production profile (an explicit variable does win, confirmed), and
`app.config.ts` now throws when the flag is true during a production build, so a
local release build fails loudly instead of shipping plain HTTP.

## 6. What is still not verified

**Encryption has not been confirmed on a physical device.** Everything above is
either compile-level evidence from a real APK or runtime evidence from the
SQLCipher CLI. The remaining step is to run the development build on hardware and
confirm the file the app itself creates is encrypted.

An Android emulator was installed and an AVD created in the build container, but
it never completed boot: the QEMU process sat at 0.2% CPU and adb held the device
`offline`, which is the usual outcome under nested virtualisation even with
`/dev/kvm` present and writable. Rather than claim a device result that was not
obtained, the step is left open.

To close it, on a machine with a phone attached:

```bash
cd apps/mobile
npm install
npm run prebuild
npm run build:dev          # installs the development build
# launch the app once so bootstrap creates the database
npm run verify:encryption
```

Expected: `RESULT: ENCRYPTED — all 4 checks passed.` Record the printed header
bytes in the report; they are the primary evidence. Note that the app creates
the database during bootstrap, so launching it is enough — no report needs to be
submitted, though submitting one makes the plaintext-marker check stronger
because real report data is then present.
