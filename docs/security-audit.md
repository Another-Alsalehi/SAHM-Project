# SAHM hands-on security audit

Evidence record for [`threat-model.md`](./threat-model.md). Everything below was executed
against a running deployment, not inferred from reading the source. Where a mitigation
turned out to be absent or ineffective the finding is recorded with the transcript that
exposed it.

- **Audited commit.** `e22580b` (pre-fix); fixes landed in `a73db3c`, tests in `6c2196f`.
- **Target.** API on `127.0.0.1:3001`–`3007`, responder dashboard on `127.0.0.1:47821`,
  PostgreSQL 16 holding the `sahm` database migrated from `packages/db/migrations`.
- **Accounts.** `responder@example.om` (role `responder`) and `admin@example.om` (role
  `admin`), both created through `create-responder`.
- **Method.** Black-box probing from `curl` plus a real Chrome session for the dashboard,
  with PostgreSQL statement logging (`log_statement='all'`) enabled so the SQL the server
  actually emits could be read rather than assumed.
- **Reproducing it.** `apps/api-server/test/security.test.ts` replays all of it as
  automated tests; `node --import tsx --test test/security.test.ts`. F-02, F-04, F-06,
  F-07 and F-08 were fixed after this audit; F-05 remains open.

---

## 1. SQL injection

### 1.1 Validated boundaries reject injection before the database

The three externally-reachable schemas refuse injection-shaped input outright:

```
POST /api/auth/login  {"email":"' OR 1=1 --"}        -> 400 {"error":"Enter a valid e-mail and password"}
POST /api/auth/login  {"email":"a'or'1'='1@example.om"} -> 400 (passes no e-mail grammar)
GET  /api/reports/status?ids=aaaaaaaa' OR 1=1 --     -> 400 {"error":"Provide 1-50 report ids"}
GET  /api/reports/status?ids=…UNION SELECT password_hash… -> 400
POST /api/reports     {"hazardType":"x'; DROP …"}    -> 400 {"error":"Invalid report"}
```

This is defence in depth, not the mitigation. The real question is what happens where
there is no schema in front.

### 1.2 The one unvalidated parameter

`GET /api/reports/:id` takes `String(req.params.id)` straight to the query. Each payload
returned a clean 404 and left the schema untouched:

```
x' OR '1'='1                                  -> 404 {"error":"Report not found"}
x'; DROP TABLE sahm_reports; --               -> 404 {"error":"Report not found"}
x' UNION SELECT * FROM sahm_responders --     -> 404 {"error":"Report not found"}
'                                             -> 404 {"error":"Report not found"}

psql> select tablename from pg_tables where schemaname='public';
 sahm_audit_events | sahm_migrations | sahm_reports | sahm_responders
```

### 1.3 What PostgreSQL actually received

A 404 alone would not prove parameterisation — a swallowed error looks the same. With
`log_statement='all'`, the server's own statement is visible:

```
LOG:  execute <unnamed>: select "id", "local_id", … from "sahm_reports"
                         where "sahm_reports"."id" = $1
DETAIL:  parameters: $1 = 'x''; DROP TABLE sahm_reports; --'
```

The statement text ends at `= $1`. The payload never enters it; it arrives in a separate
bind slot, already escaped. Conclusive.

### 1.4 The two hand-written `sql` templates

`reports.ts` and `dashboard.ts` build statements as tagged templates rather than through
the query builder, which is where a parameterisation bug would most plausibly hide. Both
bind correctly:

```
LOG:  execute <unnamed>: SELECT pg_advisory_xact_lock(hashtext($1))
DETAIL:  parameters: $1 = 'sahm-cluster:flood'

LOG:  execute <unnamed>: … count(*) FILTER (WHERE … weather_escalation >= $1)::int …
DETAIL:  parameters: $1 = '15'
```

`sql.raw` appears nowhere in the server, and no statement is assembled by concatenation.

### 1.5 Storage round-trip

A payload submitted as a citizen description is stored and returned byte-identical, which
is both the correct behaviour and further proof it was treated as data:

```
POST /api/reports  description = x'); DROP TABLE sahm_reports; --   -> 201
psql> select description from sahm_reports where local_id='sqli-probe-0001';
 x'); DROP TABLE sahm_reports; --
```

**Verdict: mitigated.** No finding.

---

## 2. Cross-site scripting

### 2.1 Payloads planted

Six payloads were stored through the unauthenticated intake, and one more through an
authenticated priority override so it would also reach the audit log:

```
<script>alert(document.domain)</script>     -> 201
<img src=x onerror="alert(1)">              -> 201
"><svg/onload=alert(2)>                     -> 201
</p><iframe src=javascript:alert(3)>        -> 201
javascript:alert(4)                         -> 201
override reason: <img src=x onerror=alert(9)> escalating  -> 200
```

All were accepted, which is correct: `CreateReportBody` strips control characters for
database safety but deliberately does not strip markup. Stripping HTML from a citizen's
words would corrupt the report, and the project's design rules make the text module
non-authoritative. Escaping is the renderer's job.

### 2.2 The API never serves an executable document

Every response — success, 400, 404, 413, 500 — carries
`Content-Type: application/json; charset=utf-8` and `X-Content-Type-Options: nosniff`, so
a payload cannot be turned into a document by navigating to an API URL directly. Helmet
also sets a restrictive CSP, HSTS, `X-Frame-Options`, `Referrer-Policy: no-referrer`, and
`x-powered-by` is disabled.

### 2.3 Browser verification

Static reasoning about React's escaping is not evidence, so the planted payloads were
opened in Chrome against the running dashboard with DevTools held open throughout. Four
surfaces were checked: the reports table, the report detail drawer, the audit log and the
live map.

**No dialog appeared on any surface.** Every payload rendered as readable literal text.
In the reports table the description column shows `<script>alert(document.domain)…`,
`<img src=x onerror="alert(1)">` and `"><svg/onload=alert(2)>` as visible characters:


The DevTools console was used to count what actually exists in the document:

```js
document.querySelectorAll('script').length      // 3  — the Vite module scripts only
document.querySelectorAll('img[src="x"]').length // 0  — no payload became an element
```

Three scripts is the application's own bundle entry; none came from report data. Zero
`img[src="x"]` is the decisive number, because `<img src=x onerror=…>` is the payload
most likely to survive a naive filter.

In the detail drawer the payload sits in the "Citizen's note" block as text, and an
Elements-panel search for `<script>alert` matches the string inside a text node rather
than an element — the DOM tree above it contains only the two Vite module tags. The score
breakdown in the same screenshot also shows `Arabic text 0`, confirming the payload
contributed nothing to the report's priority:


The audit log renders the override reason the same way —
`Priority low → critical (system suggested high): <img src=x onerror=alert(9)> escalating`
— which matters because that string came from an authenticated responder, a different
trust boundary from the citizen intake:


On the live map the pins are the raw-HTML path from §2.4, and they rendered as inert
numbered badges (`63`, `45`) alongside the `H` and `P` facility markers, with the console
counts unchanged. The basemap tiles in this screenshot show `403 Access blocked`
because OpenStreetMap refused tile requests from this origin (`Referrer-Policy:
no-referrer`). That is unrelated to the XSS question and does not affect the pins,
which are generated locally. The live map has since switched to Esri World
Street Map (`server.arcgisonline.com`, no API key) after CARTO's public CDN
started watermarking tiles with "API KEY REQUIRED":


Browser pass performed with computer-use assistance;
its screenshots and console output were re-read independently before being cited here.

### 2.4 The one raw-HTML path

`MapView.tsx` builds Leaflet `divIcon` markup as a string, so anything interpolated there
is *not* escaped:

```tsx
html: `<div class="pin pin-${r.priority}${selected ? " pin-selected" : ""}…">${Math.round(r.score)}</div>`
```

Reviewed and found safe: `priority` is constrained by the Zod enum on every write path
and `score` is an `integer` column, so only a number and one of four fixed strings can
reach it. This is a latent hazard rather than a bug — it would become exploitable the
moment someone adds report text to a pin label. Test `T-02` pins the set of admissible
interpolations and fails if any other expression appears there; it was confirmed to fail
when `r.description` was added experimentally.

**Verdict: mitigated**, with the map template flagged for review on any future change.

---

## 3. Credential handling

### 3.1 Storage

```
psql> select email, left(password_hash,34) from sahm_responders;
 responder@example.om | scrypt$16384$8$1$XgcwKBBaBUMEAnvpl…
 admin@example.om     | scrypt$16384$8$1$dJaFCvLdta6CsnVMZ…
```

scrypt at N=16384, r=8, p=1 with a 64-byte derived key and a 16-byte random salt per
account. Two accounts given the same password produce different salts and different
hashes. Verification uses `timingSafeEqual` after a length check.

### 3.2 Account enumeration

Response parity:

```
unknown e-mail, right password   -> 401 {"error":"Incorrect e-mail or password"}
known e-mail,  wrong password    -> 401 {"error":"Incorrect e-mail or password"}
```

Timing parity, 8 samples per branch, each in its own rate-limit bucket so the limiter
could not distort the measurement:

```
unknown-email         50.6 63.1 57.4 44.8 43.8 46.6 51.5 41.6 ms   mean 49.9 ms
known-email-wrong-pw  43.8 49.1 72.3 47.4 45.6 57.5 54.0 43.1 ms   mean 51.6 ms
```

A 1.7 ms (3%) difference, well inside the spread. `DUMMY_HASH` is doing its job: the
unknown-account path pays the same scrypt cost rather than returning early.

### 3.3 Sign-in lockout

```
attempts 1-10  -> 401
attempt  11    -> 429  RateLimit-Policy: 10;w=900  Retry-After: 710
correct password while locked out -> 429
X-Forwarded-For: 1.2.3.4 / 5.6.7.8 / 9.10.11.12 (TRUST_PROXY=0) -> 429, 429, 429
```

With `TRUST_PROXY=0` the limiter reads the socket peer and a spoofed header changes
nothing. Refusing even the correct password during the window is the right call for a
lockout.

### 3.4 Finding F-02 (High, fixed `a49c761`) — the lockout is bypassable under the documented production setting

`.env.example` tells operators to set `TRUST_PROXY=1` behind a reverse proxy. With that
set and **no** proxy actually appending the client address, every request can nominate its
own rate-limit bucket:

```
TRUST_PROXY=1, no real proxy — 14 failed sign-ins, rotating X-Forwarded-For:
  10.0.0.1 … 10.0.0.14  ->  401 401 401 401 401 401 401 401 401 401 401 401 401 401
```

Fourteen answered attempts against a limit of ten: unlimited credential stuffing, and
unlimited unauthenticated writes into `sahm_audit_events` as a side effect (**F-09**).

The same configuration is correct when the topology matches. Simulating a single proxy
that appends the real peer:

```
X-Forwarded-For: 10.0.0.<n>, 203.0.113.9
  attempts 1-10 -> 401 ; attempts 11-13 -> 429
```

So `trust proxy: 1` is not wrong — it is a claim about deployment that nothing verifies.
The exposure is an operator setting a documented flag on a host where the assumption does
not hold. Recommended: bucket sign-in attempts by **e-mail as well as address**, which no
header can influence, and state the required topology as a deployment precondition.
`.env.example` now carries the warning and points here. Both behaviours are pinned by
`T-03`.

### 3.5 Finding F-01 (High, fixed) — the published placeholder passed the startup check

`assertAuthConfig()` validated only length. The placeholder in `.env.example` is 53
characters, so it passed:

```
JWT_SECRET=replace-me-with-openssl-rand-hex-32-at-least-32-chars   (53 chars)
-> SAHM API listening on :3005
```

An operator copying the template and forgetting to regenerate would run a server whose
signing key is published in this repository. Forging a session then needs no account at
all:

```
jwt.sign({email:"attacker@evil.om",role:"admin"}, "<the placeholder>", {algorithm:"HS256"})

GET /api/auth/me   -> 200 {"id":"00000000-…","email":"attacker@evil.om","role":"admin"}
GET /api/audit-log -> 200   (every citizen report and every responder action)
```

In fairness, the placeholder string is one this project introduced when `.env.example`
was written; the length-only guard it slipped past is the original weakness, and any
other long template value would have done the same.

Fixed in `a73db3c`: `assertAuthConfig()` now also rejects template markers
(`replace-me`, `changeme`, `your-secret`, …) and values drawing on fewer than 12 distinct
characters.

```
replace-me-with-openssl-rand-hex-32-at-least-32-chars -> refused: still looks like the template value
aaaaaaaa… (36 chars)                                  -> refused: draws on only 1 distinct character
ead290c2ac890345952877f3b5d0a6b6…                     -> SAHM API listening on :3006
```

### 3.6 Token handling

```
alg=none forged admin token                -> 401
valid header + swapped payload + real sig  -> 401
HS256 signed with an attacker-chosen key   -> 401
garbage token                              -> 401
Authorization: Basic …                     -> 401
valid token (control)                      -> 200
```

The verify call pins `algorithms: ["HS256"]`, so algorithm-confusion is closed. The
dashboard holds the token in `sessionStorage` rather than a cookie — it dies with the
tab, and because it is never sent automatically there is no CSRF surface. `.env` is
git-ignored and no secret appears in any log statement.

### 3.7 Finding F-08 (Low, fixed `c5aa021`) — the password is passed in argv

```
$ ps -eo args | grep create-responder
create-responder.ts --email ps-probe@example.om --name PS Probe --password <example-password>
```

Readable by any local user for the lifetime of the process, and recorded in shell
history. Recommended: prompt, or read from stdin.

**Verdict: mitigated for storage, enumeration and token forgery.** F-01 and F-02 are
fixed; F-08 is fixed (`c5aa021`, password from env or a hidden prompt). The remaining
open item in this area is F-05 (TLS / reverse proxy).

---

## 4. Data exposure

### 4.1 Authentication boundary

```
GET   /api/reports                 -> 401      GET   /api/facilities            -> 401
GET   /api/reports/:id             -> 401      GET   /api/auth/me               -> 401
GET   /api/dashboard/summary       -> 401      PATCH /api/reports/:id/priority  -> 401
GET   /api/audit-log               -> 401      PATCH /api/reports/:id/status    -> 401
```

No protected route is reachable anonymously, and no 401 body carries report data.

### 4.2 What a citizen device can see

The ack after submitting is deliberately minimal, and the status lookup projects three
columns:

```
POST /api/reports -> {"id","localId","status","receivedAt","duplicate"}
   (no score, no priority, no breakdown, no clusterId, no nearestFacility, no arabicSignals)

GET /api/reports/status?ids=<one id> -> [{"localId","status","receivedAt"}]
   (ids not asked for are absent; location and description never appear)
```

### 4.3 Finding F-07 (Low, fixed `6ddc48d`) — `localId` unguessability is unenforced

The comment on the status route calls these ids "unguessable", and the mobile app does
generate UUIDv4. But `LocalId` only requires `^[A-Za-z0-9_-]{8,64}$`, so the server
happily accepts ids a third party could guess:

```
POST /api/reports localId=report01 -> 201     localId=aaaaaaaa -> 201
POST /api/reports localId=12345678 -> 201     localId=00000001 -> 201

GET /api/reports/status?ids=report01,12345678,aaaaaaaa,00000001,zzzzzzzz
[{"localId":"aaaaaaaa","status":"new",…},{"localId":"00000001",…},
 {"localId":"report01",…},{"localId":"12345678",…}]
```

The enumeration budget is 50 ids × 120 requests/min = **6,000 guesses per minute per
address**. Against UUIDv4 that is hopeless, so the deployed system is not exposed; the
finding is that the property the comment relies on is a client convention rather than a
server invariant. What leaks if it were ever violated is narrow — status and receipt
time, not location or text. Recommended: require a UUID shape, or drop the word
"unguessable" and document the convention.

### 4.4 Error handling

```
malformed JSON                 -> 400 {"error":"Invalid request"}
body over 20 kB                -> 413 {"error":"Invalid request"}
unknown route                  -> 404 {"error":"Not found"}
createdAt="not-a-date"         -> 400 {"error":"Invalid report","details":["createdAt: Invalid date"]}
x-powered-by                   -> absent
```

Forcing genuine server-side failures, by pointing an instance at a database that does not
exist:

```
GET  /api/reports            -> 500 {"error":"Unable to load reports"}
POST /api/reports            -> 500 {"error":"Unable to store the report. The app will retry."}
GET  /api/audit-log          -> 500 {"error":"Unable to load the audit log"}
GET  /api/dashboard/summary  -> 500 {"error":"Unable to load the summary"}
```

while the server log kept the detail to itself (`relation "sahm_reports" does not exist`,
stack trace, PostgreSQL error code). No table name, path, SQL fragment or stack reached
the client. The 400-level `details` array is the only structured detail returned, and it
echoes only the caller's own field names.

### 4.5 CORS

```
Origin: http://localhost:5173           -> Access-Control-Allow-Origin: http://localhost:5173
Origin: https://evil.example.com        -> (no ACAO header)
Origin: http://localhost:5173.evil.com  -> (no ACAO header)
Origin: null                            -> (no ACAO header)
```

Exact-match allow-list; no prefix or suffix bypass. Worth noting for the report: a
preflight from a disallowed origin still returns 204, and the server still *executes* a
simple cross-origin request — CORS stops the browser reading the reply, it does not
authorise the request. That is fine here because every sensitive route independently
requires a bearer token and none of them rely on ambient credentials.

### 4.6 Finding F-05 (Medium, open) — the dashboard document has no security headers

Helmet protects the API, whose responses are JSON and cannot execute script. The surface
that *does* execute script gets nothing:

```
GET http://127.0.0.1:47821/  ->  200
  Content-Type: text/html
  Cache-Control: no-cache
  (no Content-Security-Policy, no X-Frame-Options, no X-Content-Type-Options)
```

`apps/responder/index.html` sets `<meta name="referrer" content="no-referrer">` and
nothing else. Nothing in the repository serves the built dashboard: there is no
`express.static`, no Dockerfile, no nginx or Caddy configuration — and the
`deploy/Caddyfile` referenced by `.env.example` and the handoff notes **does not exist**.
So the production headers are not merely weak, they are unspecified.

This matters because the session token lives in `sessionStorage`, where page JavaScript
can read it. A single XSS would therefore be credential theft as well as defacement. A
CSP is the second line of defence that React's escaping currently has no backup from.
Recommended: add the missing reverse-proxy configuration, serve the dashboard with a CSP
(`default-src 'self'`, with `img-src` widened for Esri tiles),
`X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`, and terminate TLS there so
`REQUIRE_HTTPS=true` has something to sit behind.

### 4.7 Finding F-06 (Medium, fixed `513ba75`) — `admin` gates nothing

The role survives from the database into the token and is normalised on the way back out,
but no route consults it. `requireResponder` is the only guard in the codebase:

```
token role claim: responder
read the full audit log (every citizen, every actor) -> 200
override a priority                                  -> 200
change a report status                               -> 200

$ grep -rn 'requireAdmin|role === "admin"' apps/api-server/src apps/responder/src
  routes/auth.ts:25   (normalising the claim on sign-in)
  lib/auth.ts:72      (normalising the claim on verify)
```

Every authenticated responder holds full authority over every report and can read the
complete audit trail, including which e-mail addresses have failed to sign in. For a
prototype with a small trusted team this may be acceptable, but it should be a stated
decision rather than an accident, because the `admin` role currently implies a separation
that does not exist. A second consequence: role is read from the token, not the database,
so demoting a responder takes effect only when their token expires.

### 4.8 Finding F-04 (Medium, fixed `b67e3a9`) — sessions cannot be revoked

```
psql> delete from sahm_responders where email='responder@example.om';   DELETE 1

GET /api/audit-log  (same token) -> 200
GET /api/auth/me    (same token) -> 200 {"email":"responder@example.om","role":"responder"}
```

The account is gone and the token still authenticates, happily reporting the deleted
user's identity. Tokens are stateless, carry no `jti`, and there is no deny-list, so a
dismissed responder or a stolen token retains full access for the remainder of the
8-hour window. Signing out only clears `sessionStorage` on that one browser; it does not
invalidate anything. Recommended: either shorten the TTL substantially and refresh, or
look the account up on each request — the latter costs one indexed read and makes
revocation immediate.

**Verdict: the boundary itself is sound.** F-04, F-06 and F-07 are fixed. The remaining
open finding here is F-05 (dashboard CSP / TLS), which needs a domain and a certificate.

---

## 5. Repudiation and audit integrity

The audit table is insert-and-read only at the application layer. The only references
anywhere in the server are one `insert` in `lib/audit.ts` and one `select` in
`routes/dashboard.ts`; no route updates or deletes a row. Attribution is complete:

```
psql> select action, actor, count(*) from sahm_audit_events group by 1,2;
 login             | responder@example.om | 3
 login_failed      | nobody@example.om    | 14
 login_failed      | responder@example.om | 36
 priority_override | responder@example.om | 3
 report_created    | citizen-device       | 11
 status_change     | responder@example.om | 1
```

Overrides record the previous value, the system's suggestion, the new value and the
responder's stated reason, which is what makes the project's "explainable and overridable
by a human" rule auditable after the fact.

Two caveats for the report. The guarantee is application-level: the single database role
could still rewrite rows directly, so tamper-evidence would need an append-only store or
a hash chain. And because the trail is readable by any responder, `login_failed` rows
disclose which e-mail addresses have been tried — minor, but it is citizen-adjacent
metadata visible to the whole team.

**Verdict: mitigated** at the application layer. No finding.

---

## 6. Availability

### 6.1 Finding F-03 (High, fixed) — a database error killed the API process

Three async handlers had no `try/catch`: `POST /api/auth/login`,
`GET /api/reports/status` and `GET /api/reports/:id`. Express 4 does not route rejections
from async handlers to error middleware, so the rejection escaped to Node, which
terminates the process by default. The error middleware in `app.ts` never saw it.

```
GET  /api/reports            -> 500   (guarded)
POST /api/reports            -> 500   (guarded)
GET  /api/audit-log          -> 500   (guarded)
GET  /api/dashboard/summary  -> 500   (guarded)
POST /api/auth/login         -> (connection dropped)
GET  /api/readyz             -> (connection dropped)
GET  /api/healthz            -> (connection dropped)

server log:
  error: relation "sahm_responders" does not exist
      at async <anonymous> (/workspace/apps/api-server/src/routes/auth.ts:18:17)
  Node.js v22.14.0          <- the process exited
```

The severity comes from the project's own first design rule. One of the three
(`GET /api/reports/status`) is public and unauthenticated, and losing the process takes
intake down with it, precisely when load is highest. Phones keep queueing — the offline
design holds — but nothing is received until a human restarts the service, and this
repository ships no supervisor, no systemd unit and no restart policy.

Fixed in `a73db3c` by adding the same `try/catch` the neighbouring handlers already use:

```
POST /api/auth/login     -> 500 {"error":"Unable to sign in right now"}
GET  /api/reports/status -> 500 {"error":"Unable to look up report status"}
GET  /api/reports/:id    -> 500 {"error":"Unable to load the report"}
GET  /api/healthz        -> 200 {"status":"ok"}        <- still serving
```

`T-06` replays this in a child process against a non-existent database and asserts the
child is still alive afterwards; it fails if any of the three `try/catch` blocks is
removed. **A process supervisor is still required** — this fix removes the known
triggers, not the general class.

### 6.2 Request limits

| Surface | Limit | Measured |
|---|---|---|
| `POST /api/reports` | 60 / min / address | 65 submissions in one burst → **60 × 201, 5 × 429** |
| `GET /api/reports/status` | 120 / min / address, 50 ids per request | 125 requests → **120 × 200, 5 × 429**; a 51-id batch → 400 |
| `POST /api/auth/login` | 10 / 15 min / address, successes excluded | §3.3 |
| Request body | 20 kB | 30 kB body → 413 |
| `description` | 240 characters, control characters stripped | 241 characters → 400 |
| `GET /api/reports` | 1000 rows | configured, not load-tested |
| `GET /api/audit-log` | 200 rows | configured, not load-tested |

Each limiter cut in at exactly its configured threshold, which also confirms the three
buckets are independent: exhausting intake did not affect the status lookup.

`REQUIRE_HTTPS=true` rejects plain HTTP with 426 on every route except `/api/healthz`,
which stays open so a load-balancer probe still works — a deliberate and correctly scoped
exemption.

---

## 7. Summary

| Id | Severity | Finding | Status |
|----|----------|---------|--------|
| F-01 | High | The published `.env.example` signing key passed the startup check, allowing forged admin sessions | Fixed `a73db3c` |
| F-03 | High | A database error on three unguarded async routes terminated the API process | Fixed `a73db3c` |
| F-02 | High | `TRUST_PROXY=1` without a matching proxy makes the sign-in lockout bypassable | Fixed `a49c761` |
| F-05 | Medium | The dashboard document ships no CSP or frame/sniff headers, and no reverse-proxy config exists | Open — needs a domain and a certificate |
| F-06 | Medium | `admin` gates nothing; no privilege separation, and role is read from the token not the database | Fixed `513ba75` |
| F-04 | Medium | Tokens survive account deletion for the full 8-hour TTL | Fixed `b67e3a9` |
| F-07 | Low | The server accepts 8-character `localId`s, so "unguessable" is unenforced | Fixed `6ddc48d` |
| F-08 | Low | `create-responder --password` is visible in `ps` and shell history | Fixed `c5aa021` |
| F-09 | Low | Failed sign-ins write audit rows from an unauthenticated endpoint | Closed with F-02 |

F-05 is the remaining open finding. It is not code-only: TLS and
the reverse proxy need a domain and a certificate. F-03 is already closed (process-crash
guards), not the TLS item.

Confirmed effective, with no finding: parameterised SQL throughout including both
hand-written templates; React escaping with no raw-HTML injection of report data; scrypt
password storage with per-account salts; login timing and message parity; HS256 pinning
and rejection of forged tokens; the exact-match CORS allow-list; generic error bodies with
no internals; minimal citizen-facing responses; append-only attributed audit logging; and
the documented request limits.

### Limitations

Black-box testing by the implementer, not an independent penetration test. Single-node
local deployment: no load balancer, no TLS termination, no production PostgreSQL
configuration, because none of that exists in the repository yet. The live map adds four
tools that this audit did not probe: a note pin (`POST /api/map-notes`, an audit row,
not a score), a road route, a straight-line ruler, and a drawn zone. The road route calls
OSRM. With `OSRM_BASE_URL` unset that is the public demo server
`https://router.project-osrm.org`, and the coordinates of the two chosen points are sent;
production would use a self-hosted OSRM via `OSRM_BASE_URL`. The zone is browser-only
(`localStorage`). The server does not evaluate it, and a closed dashboard raises no
alert. A dependency audit was
run on 29 October 2026 (see §8); no scanner runs in CI. The mobile app was
covered only for local-storage encryption and transport, in
[`encryption-verification.md`](./encryption-verification.md); its UI was not fuzzed. No
review of PostgreSQL at-rest encryption, backup handling or key management, all of which
a real deployment handling citizen location data would need before going live.

---

## 8. Dependency audit

**Date.** 29 October 2026 (Asia/Muscat).

**Commands.** `pnpm audit` at the repo root; `npm audit` in `apps/mobile` (that app is
outside the pnpm workspace). Safe fixes only: HIGH/CRITICAL in production dependencies,
plus patch or minor updates already inside the declared range. No major upgrades, no
`npm audit fix --force`, no Expo SDK bump.

### Counts

| | info | low | moderate | high | critical | total |
|---|---|---|---|---|---|---|
| `pnpm audit` before | 0 | 1 | 4 | 4 | 0 | 9 |
| `pnpm audit` after | 0 | 0 | 0 | 2 | 0 | 2 |
| `npm audit` (mobile) before | 0 | 5 | 6 | 4 | 0 | 15 |
| `npm audit` (mobile) after | 0 | 5 | 6 | 3 | 0 | 14 |

### Applied

| Package | Old | New | Why |
|---|---|---|---|
| `body-parser` (transitive of Express) | 1.20.8 | 1.20.9 | HIGH, production, patch (`pnpm.overrides`) |
| `qs` (transitive of Express) | 6.16.0 | 6.16.2 | moderate, production, patch in `~6.16.0` |
| `vite` (dashboard build) | 6.4.3 | 6.4.5 | patch in `^6.0.0`; clears one HIGH and four lower Vite advisories |
| `node-forge` (transitive of Expo) | 1.4.0 | 1.4.2 | HIGH, production, patch (`overrides` in `apps/mobile/package.json`) |

### Left open

| Package | Advisory | Severity | Why not fixed |
|---|---|---|---|
| `drizzle-orm` | 1116251 / GHSA-gpj5-g38j-94v9 | high | First fix is 0.45.2, outside `^0.36.4` |
| `zod` (API + mobile) | 1243066 / GHSA-mrhx-c7xc-m3w5 | high | First fix is 4.6.6 (major 3 → 4). Mobile's copy is pulled by Expo CLI |
| `expo` / `@expo/cli` | inherited from `zod` / `deepmerge` | high | Needs an Expo SDK upgrade or a Zod 4 bump |
| `decode-uri-component` / `query-string` / `expo-router` | 1147955 / GHSA-vcc3-ghjq-m6fr | moderate | `npm audit fix --force` would install `expo-router@58` (Expo SDK major) |
| `deepmerge` / `@expo/config` | 1243505 / GHSA-gcqx-w48m-w2h4 | low | Force-fix installs `expo@51` (SDK downgrade / major) |
| `uuid` / `xcode` / `@expo/config-plugins` | 1119441 / GHSA-w5hq-g745-h8pq | moderate | First uuid fix is 11.1.1; `xcode@3.0.1` requires `uuid@^7.0.3` (no 7.x patch). Clearing it needs `xcode@4` / config-plugins 57.0.11, a transitive major |
