# SAHM security threat model

One-page STRIDE model for the SAHM prototype, written to be quoted in the project
report. Every mitigation below names the test that confirms it, so no claim here rests
on reading the code alone. The hands-on audit that produced it — transcripts, payloads
and the findings it uncovered — is in [`security-audit.md`](./security-audit.md).

Scope: `apps/api-server` (Express/PostgreSQL), `apps/responder` (React dashboard),
`apps/mobile` (Expo). Probed against a live local deployment of commit `e22580b`; the two
fixes it prompted are in `a73db3c` and the regression tests in `6c2196f`.

## Assets and trust boundaries

| # | Boundary | Who is on the far side | What crosses it |
|---|----------|------------------------|-----------------|
| B1 | Citizen phone → `POST /api/reports`, `GET /api/reports/status` | **Anyone.** No authentication, by design: a citizen in an emergency must not have to sign in. | Hazard type, GPS fix or explicit null, battery or explicit null, free Arabic/English text, device-generated `localId` |
| B2 | Responder browser → authenticated API | A named responder holding an 8-hour bearer token | Every report in the system, the full audit trail, priority overrides and status changes |
| B3 | API → PostgreSQL | Trusted network; single application role | All persisted data including responder password hashes |
| B4 | API → Open-Meteo | Untrusted third party over the public internet | Rainfall and wind readings that can raise a report's priority |
| B5 | Phone → on-device SQLite | The holder of the unlocked phone, and any process with filesystem access | The offline queue of unsent reports |
| B6 | API → OSRM | Untrusted third party when `OSRM_BASE_URL` is unset: the public demo `https://router.project-osrm.org`. Production sets `OSRM_BASE_URL` to a self-hosted OSRM. | The coordinates of the two points a responder chose. The reply is a road geometry, a distance, and a duration. It does not change a report's score. A failure answers 502 and does not block intake. Mitigated by a per-responder rate limit (**30/min**) on `GET /api/road-route`, keyed on `req.user.id`. |
| B7 | API → Overpass | Untrusted third party. Default `https://overpass.openstreetmap.fr/api/interpreter`, then `https://overpass-api.de/api/interpreter`. `OVERPASS_URL` overrides the first host. | The map rectangle a signed-in responder is viewing, and nothing else. The reply is public waterway geometry. It does not change a report's score. A failure answers 502 or 503 and the map says the channels are unavailable. Mitigated by a per-responder rate limit (**60/min**) on `GET /api/wadis` (map pans create many bbox queries; client debounces 400 ms on `moveend`). |
| B8 | API → RainViewer, then the browser → RainViewer tiles | Untrusted third party. The index is `https://api.rainviewer.com/public/weather-maps.json` (`RAINVIEWER_URL` overrides it). Tiles are loaded by the browser from `https://tilecache.rainviewer.com` only. | The server fetches the public frame index and returns tile ids. The browser then requests the tiles for the area on screen, so RainViewer sees that viewport. No report, name, or account is sent. A failure answers 502 and the map says the radar is unavailable. Mitigated by a per-responder rate limit (**20/min**) on `GET /api/rain-maps`; the client refreshes the catalog every 5 min (15 min under Field Focus). |
| B9 | API → Overpass (fuel stations) | Untrusted third party. Same Overpass endpoints as B7 (`OVERPASS_URL` overrides the first host). | Only the map rectangle a signed-in responder is viewing. The reply is public `amenity=fuel` points. It does not change a report's score or the emergency facility list. A failure answers 502 or 503 and the map says fuel stations are unavailable. Mitigated by a per-responder rate limit (**60/min**) on `GET /api/fuel-stations` (same 400 ms pan debounce as wadis). |
| B10 | API → Open-Meteo (outlook) | Untrusted third party. `https://api.open-meteo.com/v1/forecast`. | Authenticated users can request weather for arbitrary coordinates. Mitigated by a per-responder rate limit (**30/min**), a 10-minute cache, a bounded cache, and 502 without upstream details. Residual risk: low. The Overview UI only offers wilayat centres (2-decimal rounded). No report, name, or account is sent upstream. The reply does not change a report's score. |
| B11 | Citizen phone → `GET /api/tiles/:z/:x/:y.png` → API → `https://tile.openstreetmap.org` | **Anyone.** The citizen app has no login, so the tile route is public. OSM is an untrusted third party. | The phone used to load raster tiles directly from OSM, so OSM saw the citizen's IP and the area on screen. The picker now requests `{API}/api/tiles/{z}/{x}/{y}.png` only (tile numbers, no lat/lng query). The API fetches `https://tile.openstreetmap.org/{z}/{x}/{y}.png` with a host fixed in code, integers checked (z 0–19, x/y in 0..2^z−1), a 5 s timeout, a 24 h in-memory cache of at most 256 tiles (oldest evicted), and **300/min per IP** (separate from the 60/min report intake limit). OSM sees this server's IP and the tile path. A failed fetch answers a generic 502; the picker still lets the citizen pick a point on a blank map. Remaining limits: the server's IP still reaches OSM; the route is a public prototype service, not for production. |

The assets worth protecting, in order: the **availability** of intake (a lost report may
be a lost life), the **location and words of citizens** who reported a hazard, the
**integrity of the audit trail** that makes every priority decision attributable, and
**responder credentials**.

## STRIDE

| | Threat | Where | Mitigation | Status |
|---|---|---|---|---|
| **S**poofing | Fabricated hazard reports from a hostile client | B1 | Accepted risk: intake must stay anonymous. Bounded by a 60 req/min/IP limiter; every report is attributed to `citizen-device` in the audit log and no report dispatches anything without a human responder acting on it | Accepted by design |
| | Forged responder session | B2 | HS256 JWT, algorithm pinned on verify; `alg=none`, re-signed payloads and foreign-secret tokens all rejected | Verified (T-04) |
| | Server boots with a publicly known signing key | B2 | `assertAuthConfig()` rejects secrets under 32 chars, template markers and low-entropy values | Fixed, was **F-01** |
| **T**ampering | SQL injection | B3 | Drizzle binds every value; the two hand-written `sql` templates also bind. Zod rejects malformed input at the boundary first | Verified (T-01) |
| | Stored XSS in the dashboard | B2 | React escapes all report text; no `dangerouslySetInnerHTML` anywhere. Leaflet HTML is limited to a score, the priority enum, closed class names, hex dot colours, and `escapeHtml` captions | Verified (T-02) |
| | Priority silently altered | B2 | Overrides require a reason of 3+ characters, are row-locked, and never overwrite an existing human decision during re-scoring | Verified (existing suite) |
| **R**epudiation | A responder denies an override, or erases the trail | B2 | Audit rows are insert-and-read only: no route updates or deletes them. Every mutation records an actor, the old and new value, and the reason | Verified (T-05) |
| **I**nformation disclosure | Citizen location or text read by an anonymous caller | B1/B2 | Every report-reading route requires a token; the public status lookup returns only `localId`, `status`, `receivedAt`; the citizen ack carries no score, cluster or location | Verified (T-04) |
| | Internals leaked through errors | B1/B2 | Generic bodies on 4xx/5xx; details logged server-side only; `x-powered-by` disabled | Verified (T-04) |
| | Credentials recovered from the database | B3 | scrypt (N=16384, r=8, p=1, 64-byte key) with a 16-byte per-account random salt; comparison is `timingSafeEqual` | Verified (T-03) |
| | Traffic read in transit | B1/B2 | `REQUIRE_HTTPS=true` rejects plain HTTP with 426 (except the load-balancer health probe). Mobile cleartext is blocked in production builds | Partly open — **F-05** |
| | Token stolen from the browser | B2 | Token held in `sessionStorage`, not a cookie, and discarded when the tab closes; no CSRF surface since it is never sent automatically. But the dashboard document ships no CSP | Partly open — **F-05** |
| **D**enial of service | A database fault takes the whole API down | B1 | Every async handler now catches its own failures and answers 500; the process stays up and keeps serving | Fixed, was **F-03** |
| | Request flooding | B1 | 60/min intake, 120/min status lookup, 10/15min sign-in, **300/min** public map tiles (B11, separate bucket); 20 kB body cap; 240-char description cap; 50-id batch cap; 1000-row list cap | Each limiter measured cutting in at its threshold (audit §6.2); tile 429 in `osm-tiles.test.ts`; caps pinned by T-03/T-04 |
| | Citizen map tiles expose the phone's IP and area to OSM | B11 | Tiles are fetched by the API from a host fixed in code; the phone never talks to OSM. z/x/y are integers; other input is 400. Upstream failures are a generic 502. Cache and 300/min per IP bound the relay. OSM still sees this server's IP. Prototype only. | Verified (`osm-tiles.test.ts`) |
| | Sign-in lockout bypassed | B2 | Per-IP limiter plus a per-email limiter with the same 10 / 15-minute budget | Fixed **F-02** `a49c761` |
| | Hostile weather feed stalls intake | B4 | Enrichment runs before the transaction under a 1.5 s `AbortSignal.timeout`; an unreachable or slow feed adds a fixed +3 precaution instead of blocking the report | Verified (existing suite) |
| | One responder burns the shared Open-Meteo outlook quota with many distinct coordinates | B10 | Per-responder 30/min limiter on `GET /weather/outlook`; 10-minute cache per rounded location; LRU cache capped at 60 keys with oldest eviction; 502 bodies stay generic | Verified (outlook limiter + cache tests) |
| | One responder floods OSRM / Overpass / RainViewer proxies | B6–B9 | Per-responder limiters on `GET /road-route` (30/min), `/wadis` (60/min), `/fuel-stations` (60/min), `/rain-maps` (20/min); keyed on account id; generic 429 bodies | Verified (integration suite rate-limit tests) |
| | Chosen map points leave the deployment | B6 | Sent only when a signed-in responder asks for a road route. The default host is the public demo; production sets `OSRM_BASE_URL`. The duration is labelled an estimate with no live traffic. A failed call answers 502. Rate-limited at 30/min per responder. | Documented; the 502 and 429 are covered by the integration suite |
| | A closed dashboard misses an arrival inside a drawn zone | Responder browser | The zone is `localStorage` only. The server does not evaluate it, and a closed dashboard raises no alert. | Accepted limit |
| **E**levation of privilege | A responder acts beyond their remit | B2 | `requireAdmin` on `GET /audit-log`; role is read from the live account row. Priority overrides remain available to every responder | Fixed **F-06** `513ba75` |
| | A revoked responder keeps access | B2 | Each authenticated request looks the account up by id; a deleted responder gets 401. Token format and 8-hour TTL unchanged | Fixed **F-04** `b67e3a9` |

## The four required categories

### 1. SQL injection — mitigated

**Mitigation.** All data access goes through Drizzle, which sends values as bind
parameters. The two statements written by hand as `sql` templates (the dashboard summary
aggregate and the clustering advisory lock) interpolate through the same tagged-template
binding, not into the statement text. `sql.raw` is not used anywhere. Zod rejects
injection-shaped input at the HTTP boundary before it ever reaches the database.

**Manual test.** Six payloads, including `x'; DROP TABLE sahm_reports; --`, were sent
through the one parameter with no schema validation in front of it
(`GET /api/reports/:id`) and through a citizen `description`. With PostgreSQL statement
logging enabled, the server's query arrives as `… where "sahm_reports"."id" = $1` with
the payload in a separate `parameters:` line. All four tables survived; the payload came
back from storage byte-identical. Transcript: audit §1. Regression: `T-01` (4 tests).

### 2. Cross-site scripting — mitigated

**Mitigation.** Report text is stored verbatim — stripping HTML on input would corrupt a
citizen's words, and the control-character filter in `CreateReportBody` exists for
database safety, not for escaping. Escaping happens at render: the dashboard is React,
which escapes interpolated text by default, and the repository contains no
`dangerouslySetInnerHTML`, no `innerHTML` assignment and no `eval`. Leaflet builds a few
HTML strings. Report pins interpolate `Math.round(r.score)` and the closed `priority`
enum. Facility letters and pin class names are closed sets. Ruler and zone dots use hex
colour literals. Distance and route captions go through `escapeHtml` before they enter
the icon. `T-02` fails if a new interpolation is not one of those.

**Manual test.** Five payloads (`<script>`, `<img onerror>`, `"><svg onload>`,
`</p><iframe>`, `javascript:`) were stored through the public intake and a sixth through a
responder override reason, then opened in Chrome on the reports table, the report drawer,
the audit log and the live map. No dialog fired on any surface; every payload rendered as
readable literal text, and `document.querySelectorAll('img[src="x"]').length` returned
`0` while the only `<script>` elements in the document were the application's own.
Screenshots and console output: audit §2.3. Regression: `T-02` (4 tests). The map-HTML
test allows a score, the priority enum, closed facility letters and pin classes, hex
ruler colours, and `escapeHtml` of the ruler and route captions. Anything else fails it.

### 3. Credential handling — mitigated, with one deployment-dependent gap

**Mitigation.** Passwords are stored as scrypt hashes with a per-account random salt and
compared with `timingSafeEqual`. A sign-in against an unknown e-mail still performs a
full scrypt computation against `DUMMY_HASH`, so the response time does not reveal
whether an account exists; the error text and status are byte-identical in both cases.
Sign-in is limited to 10 attempts per 15 minutes per client address, successes excluded.
The signing key must be at least 32 characters, must not contain a template marker, and
must not be low-entropy, or the server refuses to start. `.env` is git-ignored; no secret
is ever logged.

**Manual test.** Hashes at rest confirmed to be `scrypt$16384$8$1$…` with differing salts
for two accounts sharing a password. Timing measured over 8 samples per branch: 49.9 ms
for an unknown e-mail against 51.6 ms for a known one — a 3% difference, inside noise.
The lockout engaged on the 11th attempt and refused the *correct* password while active.
A token forged with the published `.env.example` placeholder was accepted for full
responder and admin access before **F-01** was fixed; after the fix the server will not
boot on that value. Transcript: audit §3. Regression: `T-03` (6 tests).

### 4. Data exposure — mitigated, with three open items

**Mitigation.** All eight report-reading and report-mutating routes reject an anonymous
caller with 401 and an empty body. The public status lookup projects three columns only,
returns nothing for ids it was not asked for, and caps a batch at 50. The citizen ack
returns five fields and deliberately omits score, breakdown, cluster and facility. CORS
is an exact-match allow-list — no prefix or suffix bypass. Error bodies are fixed strings
with no table names, SQL, paths or stack traces.

**Manual test.** Anonymous requests to all eight protected routes; six classes of forged
or tampered token; five disallowed origins including `localhost:5173.evil.com`; four
error classes plus a genuine 500 forced by pointing the API at a non-existent database,
checked for leaked internals. Transcript: audit §4. Regression: `T-04` (6 tests).

**Still open.** The dashboard document carries no CSP, so one XSS would also be token
theft (**F-05**). That is not code-only: TLS and the reverse proxy need a domain and a
certificate. F-04 and F-07 are fixed.

## Open findings, in priority order

F-02, F-04, F-06,
F-07 and F-08 are fixed. **F-05 stays open** (TLS and the reverse proxy need a domain and
a certificate). **F-03 stays closed** (process-crash guards; it is not the TLS finding).

| Id | Severity | Summary | Status |
|----|----------|---------|--------|
| F-02 | High | `TRUST_PROXY=1` without exactly one real proxy in front makes the sign-in lockout bypassable by rotating `X-Forwarded-For` | Fixed `a49c761` |
| F-05 | Medium | The dashboard HTML ships no CSP or frame/sniff headers, and no reverse-proxy config exists in the repo | Open — needs a domain and a certificate |
| F-06 | Medium | `admin` gates nothing; every responder can override any priority and read the whole audit log | Fixed `513ba75` |
| F-04 | Medium | A deleted or dismissed responder's token keeps working for up to 8 hours | Fixed `b67e3a9` |
| F-07 | Low | The server accepts 8-character `localId`s, so unguessability is unenforced | Fixed `6ddc48d` |
| F-08 | Low | `create-responder --password` is visible in `ps` and shell history | Fixed `c5aa021` |
| F-09 | Low | Failed sign-ins write audit rows from an unauthenticated endpoint | Closed with F-02 |
| F-11 | Low | Citizen map picker loaded OSM tiles from the phone, so OSM saw the citizen's IP and approximate area | Mitigated — remaining limits below |

Fixed during this audit: **F-01** (template signing key accepted at boot) and **F-03**
(a database error terminated the API process), both in commit `a73db3c`. **F-10**, the
production cleartext-HTTP leak, was fixed earlier in
[`encryption-verification.md`](./encryption-verification.md).

## Map tools

The live map has four tools. None of them changes a report's score or priority.

| Tool | Where it lives | What it does | Limit |
|------|----------------|--------------|-------|
| Note pin | `POST /api/map-notes`, listed by `GET /api/map-notes` | Stores the note as an audit row (`action: map_note`) with the signed-in responder, the time, and the coordinates. The text is trimmed, at most 500 characters, and a NUL is rejected. | Authenticated. It is an audit insert, not a report. |
| Road route | `GET /api/road-route` → OSRM (B6) | Driving route between two points the responder chose. Those coordinates are sent to OSRM. | Public demo server unless `OSRM_BASE_URL` points at a self-hosted OSRM. The duration is an estimate with no live traffic. HTTP 502 or a network failure is "routing service unavailable right now"; no connecting road is a different message. |
| Ruler | Responder browser | Straight-line distance between two clicks. | Labelled "straight-line distance". Not a road distance. |
| Drawn zone | Responder browser, `localStorage` (`sahm.geofence.zone`, `.seen`, `.alerts`) | While the dashboard is open, a later report inside the saved ring is flagged. The first list in that browser is a baseline. | Browser-only. The server does not evaluate the zone. No alert while the dashboard is closed. Refresh keeps the zone. |
| Wadis and flood channels | `GET /api/wadis` → Overpass (B7) | Glowing blue lines for waterways already in OpenStreetMap (`river`, `stream`, `wadi`, `drain`, `ditch`, `canal`, `floodway`), for the rectangle on screen. | Off until a responder turns it on. The browser stops fetching when the view spans more than 1.8° (`MAX_SPAN` in `WadiLayer.tsx`); that is the limit users meet. The API separately rejects a rectangle wider than 2.2° (`WadiQuery` in `api-zod`) as server protection. The query is built only from those four numbers. Highways and neighbourhoods stay on the basemap. |
| Fuel stations | `GET /api/fuel-stations` → Overpass (B9) | Teal fuel-pump markers for OpenStreetMap `amenity=fuel` nodes and ways (way centre), for the rectangle on screen. | Off until a responder turns it on. Information only for logistics — not part of the priority score or the emergency facility list. Same 1.8° browser / 2.2° API rectangle limits as wadis. The query is built only from those four numbers. OSM data may be incomplete; production should use its own Overpass server. |
| Rain and cloud radar | `GET /api/rain-maps` → RainViewer (B8) | Animated radar tiles, and infrared cloud tiles when that list is present. The slider plays observed frames and any nowcast frames the feed includes. | Off until a responder turns it on. The free index is the past two hours at 10-minute steps. Forecast and cloud frames are shown when RainViewer sends them, and the label says so. The server refuses any path that is not a RainViewer tile id. Radar tiles stop at zoom 7 and are scaled when the map is closer. |

## What this model does not cover

Physical device seizure beyond the on-device encryption already assessed; the security of
Open-Meteo itself; the security of the public OSRM demo server (production should set
`OSRM_BASE_URL` to a self-hosted instance); the public Overpass interpreters (production
can set `OVERPASS_URL`); PostgreSQL hardening, backup and at-rest
encryption, none of which is configured in this repository; and any deployment surface,
since no deployment configuration exists yet. No penetration test by an independent party
has been carried out, and no dependency vulnerability scan is part of the pipeline.
