# SAHM — Spatial Alert and Hazard Management

An offline-first emergency reporting and response-support prototype for Oman.
Final-year project, Department of Computer Science, Sultan Qaboos University.

Team: Abdallah Ahmed Al-Muaini, Waleed Shuwain Alsalehi, and Omer Abdulwahad Ahmed Al Balushi.
Supervisor: Dr. Hala Mulki.

A citizen taps one hazard icon; the app captures GPS, timestamp and battery
level, accepts an optional short Arabic note, and stores the report locally
**before** trying to send it. If there is no connectivity the report stays
queued on the device and syncs automatically on reconnect. The backend groups
nearby reports of the same hazard, computes an explainable priority score, and
the responder dashboard shows them on a live map where a human can override any
priority, with the override logged.

This is a demonstration and evaluation prototype. It does not contact emergency
services and makes no autonomous dispatch decisions; every priority is advisory
and human-reviewable.

## Design rules that must not be broken

These were hard-won fixes from an earlier prototype.

- **Never fake data.** No GPS reading means `null`, never a default coordinate.
  No battery reading means `null`, never `0` — a fake 0% silently inflates urgency.
- **Never lose a report.** Persist locally before attempting to send.
- **Idempotent submission.** Each report carries a device-generated UUID; a
  resend returns success without creating a duplicate.
- **Text is optional and never blocking.** The Arabic module must never delay or
  prevent delivery.
- **Every decision explainable and overridable**, with the override audited.

## Layout

```
apps/api-server    Express + TypeScript + PostgreSQL (Drizzle ORM)
apps/mobile        Expo SDK 57 (React Native) + SQLite offline queue
apps/responder     React + Vite + Leaflet + Tailwind dashboard
packages/db        Drizzle schema + SQL migrations
packages/api-zod   Shared API contract (zod schemas + types)
packages/api-client-react  React Query client for the dashboard
docs/              Security, encryption, attribution and evaluation records
tools/             Repository maintenance scripts
```

What is in `docs/`:

| File | What it is |
|---|---|
| [`threat-model.md`](docs/threat-model.md) | One-page STRIDE model, written to be quoted in the report |
| [`security-audit.md`](docs/security-audit.md) | The hands-on audit behind it, with transcripts |
| [`encryption-verification.md`](docs/encryption-verification.md) | SQLCipher evidence record, and the on-device step still outstanding |

`apps/mobile` is deliberately **outside** the pnpm workspace; Expo and Metro are
most reliable with their own `npm install`.

## Running it

Requires Node 22+, pnpm 9, and PostgreSQL 14+.

```bash
# 1) Backend and database
cp .env.example .env              # set DATABASE_URL and a 32+ char JWT_SECRET
pnpm install
pnpm db:migrate
SAHM_RESPONDER_PASSWORD="at-least-12-characters" pnpm create-responder --email you@example.om --name "Your Name"
# or omit the env var to be prompted (input is hidden). Do not pass --password.
pnpm dev:api                      # http://localhost:3001

# 2) Dashboard
pnpm dev:responder                # http://localhost:5173

# 3) Mobile app
cd apps/mobile
cp .env.example .env              # EXPO_PUBLIC_API_URL must be your LAN IP, not localhost
npm install --legacy-peer-deps    # see "Known issues"
npx expo start
```

### Environment variables

Copy `.env.example` to `.env` and replace every placeholder. The backend
reads `DATABASE_URL`, `TEST_DATABASE_URL` (tests only), `JWT_SECRET`
(32+ characters), `PORT`, `CORS_ORIGINS`, `TRUST_PROXY`, and
`REQUIRE_HTTPS`. The mobile app reads `EXPO_PUBLIC_API_URL` and
`SAHM_ALLOW_CLEARTEXT` from `apps/mobile/.env`. Never commit a real `.env`.

## Tests

```bash
pnpm test                         # backend tests against a real PostgreSQL
cd apps/mobile && npm test        # mobile unit tests (guarded minimum count)
pnpm --filter @sahm/responder test
pnpm -r typecheck
```

The backend suite needs a reachable `TEST_DATABASE_URL` (a real PostgreSQL; the
DB-backed files each use their own database). If that database cannot be reached
the run **fails** instead of reporting a green result with the database tests
missing. `apps/api-server/test/expected-count.json` sets the minimum test count
(`pnpm test` exits 1 below it). Set `SAHM_ALLOW_DB_SKIP=1` only when you mean to
run without a database. A full API run is at least the `minTests` value in that
file, with 0 skipped unless you deliberately allow DB skips.

Mobile tests use the same style of guard: `apps/mobile/tests/expected-count.json`
plus `apps/mobile/scripts/run-tests.mjs`. The count is **pass + fail + skipped**
(the node `--test` `tests` line). Five encryption tests build real SQLCipher and
plaintext databases with the `sqlcipher` and `sqlite3` CLIs. If either CLI is
missing, those five are **skipped with a WARNING** (they must never disappear
from the summary as “skipped 0”). **Install `sqlcipher` and `sqlite3` and get
those five passing before the final evaluation** — a run that only skips them is
not enough for the encryption claim.

The security suite creates its own `<test-db>_security` database on first run,
because `node:test` runs files in parallel and both DB-backed suites truncate
tables between tests.

## Arabic hazard-context module

A deliberately small, advisory feature: normalise the text, match a curated
hazard lexicon across six categories (flooding, fire, injury, trapped, danger,
collapse), and contribute at most 10 of the 100 priority points. It is a pure
function with no I/O, so it cannot delay delivery.

Two annotators labelled the 60-sentence fallback set independently. Round-1 mean
Cohen's kappa was **0.554** (below the 0.60 target). Disagreements were
adjudicated after the rules were clarified.

The +0.05 improvement-over-baseline target was **NOT met** on any dataset.

Held-out half = **2,989** tweets (ArabicFloods 1,873, IDRISI 1,116) from
ArabicFloods + **IDRISI `LMD/data/AR`** (loaded 6,540, deduped 6,540 → 5,991).
The lexicon was extended on a development half only; the held-out half was
scored once by `eval/external/run.ts`. The split ID list is not redistributed
in this repository:

| | ArabicFloods F1 | IDRISI recall |
|---|---|---|
| Original module | 0.706 | 54.2% |
| Baseline (original lexicon) | 0.785 | 57.7% |
| Expanded-lexicon module | 0.818 | 78.0% |
| Baseline (expanded lexicon) | 0.810 P / 0.822 R → 0.816 F1 | 78.5% |

The original-lexicon rows were measured on this same held-out ID list before the
lexicon was replaced, and were not re-run here.

60-sentence adjudicated set, macro-F1: original module 0.657 vs baseline 0.651
(+0.006); expanded module 0.677 vs baseline 0.662 (+0.015); flooding F1
0.64 → 0.76. Weak categories: danger recall 0.26 (27 items), trapped recall 0.47.

Datasets: **ArabicFloods** (Alharbi & Lee 2019, ACL W19-5609) and the **IDRISI**
Arabic subset (Suwaileh et al., CC BY 4.0). Kawarith and FloDusTA were not used
directly because they distribute IDs only. ArabicFloods permission was requested;
no reply was received; used with citation for academic research. Tweet text is
not stored in this repo. Reproduce the external numbers with
`apps/api-server/eval/external/run.ts` after cloning both corpora into the
git-ignored `eval/external/data/` folder (IDRISI from **`LMD/data/AR`**, with your own fixed split).

The 60-sentence set is small and team-written. "Related" in the external sets
means event-related (including COVID updates and school-closure notices), so
those numbers measure relevance, not emergency-report detection. The added rain
terms raised recall but may add false alarms.

Full tables and error listings:
[`apps/api-server/eval/README.md`](apps/api-server/eval/README.md).

## Encryption at rest

The offline queue is encrypted with SQLCipher, keyed from `expo-secure-store`.
This only works in a **development or production build** — Expo Go ships plain
SQLite regardless of configuration. Verify it rather than trusting the UI:

```bash
cd apps/mobile && npm run verify:encryption
```

See [`apps/mobile/README.md`](apps/mobile/README.md) for the build steps and
[`docs/encryption-verification.md`](docs/encryption-verification.md) for the
evidence record.

## Security

[`docs/threat-model.md`](docs/threat-model.md) is the one-page STRIDE model;
[`docs/security-audit.md`](docs/security-audit.md) is the hands-on audit that
produced it, with the transcripts behind every claim. SQL injection, XSS,
credential handling and data exposure are each mitigated and each has a test.

Deployment findings remain open. They are deliberately **not fixed yet** —
they turn on a deployment topology that has not been chosen. The two that matter most
before any real deployment are **F-02** (set `TRUST_PROXY=1` only behind exactly
one proxy that appends the client address, or the sign-in lockout can be
bypassed) and **F-05** (nothing in this repository serves the dashboard, so it
ships no Content-Security-Policy and there is no TLS termination for
`REQUIRE_HTTPS=true` to sit behind).

## Known issues

- Evaluation scripts must be run as `npx tsx eval/<script>.ts`. Under pnpm 9,
  `pnpm <script> -- --flag` forwards the `--` literally and `parseArgs` rejects it.
- App icons in `apps/mobile/assets/` are generated placeholders; replace them
  with the real brand artwork.

## Not done yet

No TLS deployment and no CI pipeline yet. Facility coordinates are now a 315-entry OSM list (ODbL) with team manual checks for about 12 entries — see `docs/data/facilities_final.csv`. Encryption
at rest is now verified at compile level and by a headless checker, but not yet
on physical hardware — see
[`docs/encryption-verification.md`](docs/encryption-verification.md) §6. The
threat model is written; its seven open findings are listed in
[`docs/threat-model.md`](docs/threat-model.md).

## Attribution

Emergency facility points in `apps/api-server/src/lib/facilities.json` come from
[OpenStreetMap](https://www.openstreetmap.org/copyright) (© OpenStreetMap
contributors, ODbL), with team manual verification for about 12 entries.
Provenance (verification, source, licence columns) is in
`docs/data/facilities_final.csv`. Do not copy facility data from Google Maps.
Map tiles in the responder dashboard and the mobile map picker also use
OpenStreetMap.

## License

MIT — see [`LICENSE`](LICENSE). Third-party data and map attribution are
recorded in [`docs/attribution.md`](docs/attribution.md) and above.
