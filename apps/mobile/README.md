# SAHM mobile app

Expo (React Native) citizen reporting app. Deliberately **outside** the pnpm
workspace — Expo and Metro are most reliable with their own `npm install`.

```bash
cd apps/mobile
cp .env.example .env     # EXPO_PUBLIC_API_URL must be your machine's LAN IP, not localhost
npm install
npm test                 # unit tests + minimum-count guard (see tests/expected-count.json)
```

Five tests under `tests/encryption.test.ts` need the `sqlcipher` and `sqlite3`
CLIs. Without them the suite still runs, but those five are skipped with a
WARNING and counted as skipped. Install both CLIs and re-run so they pass
**before the final evaluation**.

## Expo Go vs. a development build

Expo Go **cannot** encrypt the local queue. It ships plain SQLite regardless of
what `app.config.ts` says, so `["expo-sqlite", { useSQLCipher: true }]` has no
effect there. This is an Expo platform limitation, not a bug in this app. Any
test of encryption-at-rest must use a development build.

| | Expo Go | Development build |
|---|---|---|
| Offline queue, sync, GPS, battery | yes | yes |
| SQLCipher encryption at rest | **no** | yes |
| Settings → Encrypted storage | `–` "Off in this build" | `✓` once a report exists |

## Running on a physical phone

On a shared LAN, `npx expo start --go` and scan the QR is enough, with
`EXPO_PUBLIC_API_URL` set to the computer's LAN IP.

`npx expo start --tunnel` is **not** an option: Expo bundles ngrok 2.3.41 and
ngrok has retired the anonymous v2 tunnels it relies on, so the command dies with
`TypeError: Cannot read properties of undefined (reading 'body')`. Expo's
`EXPO_PACKAGER_PROXY_URL` accepts any other tunnel in its place — Metro and the
API each need one, since the phone cannot reach either on loopback:

```bash
cloudflared tunnel --url http://127.0.0.1:8081   # Metro
cloudflared tunnel --url http://127.0.0.1:3001   # API
```

```bash
# apps/mobile/.env
EXPO_PUBLIC_API_URL=https://<api-subdomain>.trycloudflare.com
```

```bash
EXPO_PACKAGER_PROXY_URL=http://<metro-subdomain>.trycloudflare.com npx expo start --go
```

Two details that are easy to get wrong:

- Give the proxy URL as `http://`, not `https://`. Expo rewrites an https proxy
  to port 443 and then hands Expo Go `exp://host:443`, which Expo Go dials as
  cleartext and fails. With `http://` the port is omitted, and Cloudflare serves
  the same hostname on both 80 and 443.
- `--go` is required. `expo-dev-client` is a dependency, so without it the CLI
  advertises the `sahm://` dev-build scheme rather than `exp://`.

## Building a development build

### Locally (`expo run:android`)

Needs the Android SDK and NDK. On a machine without Android Studio:

```bash
bash ../../tools/install-android-sdk.sh
export ANDROID_HOME="$HOME/android-sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
```

Then:

```bash
npm run prebuild        # generates android/ from app.config.ts
npm run build:dev       # assembles and installs the debug APK
```

`android/` is generated and git-ignored; re-run `prebuild` after any change to
`app.config.ts`. Never hand-edit it.

### On EAS

```bash
npx eas build --profile development --platform android
```

`eas.json` defines three profiles. `development` produces an internal-distribution
APK with the dev client; `production` builds an app bundle and pins
`SAHM_ALLOW_CLEARTEXT=false`.

## Verifying encryption is actually active

Do not trust a tick in the UI, and do not trust `PRAGMA cipher_version` — it
returns a version string even for a plaintext database, and SQLCipher will open
and serve that file without complaint. The only proof is the bytes on disk:

```
plaintext SQLite : "SQLite format 3\0"   (hex 53514c69746520666f726d6174203300)
SQLCipher        : 16 bytes of random salt
```

With the development build installed and **at least one report submitted** (the
file has no header until something is written), run from your computer:

```bash
npm run verify:encryption
```

It pulls the database off the device with `adb exec-out run-as om.edu.squ.sahm`
— no root needed, because a development build is debuggable — and applies four
independent checks: the header is not the plaintext magic string, the stock
`sqlite3` client cannot open the file, no plaintext schema marker appears in the
raw bytes, and the file is large enough to hold the schema. It exits non-zero if
any check fails, so it works as a release gate.

Expected output:

```
RESULT: ENCRYPTED — all 4 checks passed.
```

To verify a file you already have, or to confirm the script itself is honest:

```bash
npm run verify:encryption -- --file /path/to/some.db
```

Checked into the test suite are five cases that build real SQLCipher and
plaintext databases with SAHM's actual schema and assert the script exits 0 and
1 respectively, so the detector is proven against real SQLCipher output rather
than assumed correct.

### If it reports NOT ENCRYPTED

- You are running Expo Go, which stores under `host.exp.exponent`, not `om.edu.squ.sahm`.
- The `expo-sqlite` plugin did not take effect — re-run `npm run prebuild` and check
  that `android/gradle.properties` contains `expo.sqlite.useSQLCipher=true`.
- A database created before SQLCipher was enabled was reused. `openDatabase()`
  deletes an unreadable file and starts fresh, but a *readable* plaintext file is
  not replaced. Clear app data and submit a new report.

## Encryption design

- A 32-byte random key is generated on first launch with `expo-crypto` and kept
  in `expo-secure-store` (Android Keystore / iOS Keychain) under
  `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`. It is never written to the database,
  logged, or transmitted.
- `PRAGMA key = "x'<hex>'"` passes it as a raw key, so SQLCipher skips key
  derivation and stores a random salt in the file header.
- If the file cannot be opened — a lost key after a device restore, or a
  plaintext database after enabling SQLCipher — the file is deleted and
  recreated. Reports already delivered live on the server; this trades a
  possible loss of undelivered local reports against being permanently unable
  to open the queue. Reconsider if that balance is wrong for your deployment.

## `.env` and cleartext traffic

`SAHM_ALLOW_CLEARTEXT=true` permits plain HTTP, which LAN development over
`http://192.168.x.x:3001` requires. Expo loads `.env` for **every** build and
only an explicitly set environment variable overrides it, so a local `.env` is
enough to emit `usesCleartextTraffic="true"` into a production manifest.
`app.config.ts` therefore fails the build if the flag is true while
`EAS_BUILD_PROFILE=production` or `NODE_ENV=production`.

A full evidence record — the configuration chain, the SQLCipher symbols found in
a real APK, and the two bugs this turned up — is in
[`docs/encryption-verification.md`](../../docs/encryption-verification.md).

## Known issues

- The `userInterfaceStyle: "automatic"` setting needs `expo-system-ui`, which is
  not installed; prebuild warns and ignores it. Dark mode in the app comes from
  React Native's own appearance API, so this only affects the native theme.
- Placeholder app icons in `assets/` were generated by
  `tools/generate-placeholder-icons.py`; replace with the real brand artwork.
