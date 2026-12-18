# Decision log

Short record of scoring decisions that were changed on purpose. Newest first.

## 2026-11-15 — Responder map: cluster multi-select, pin shapes, layers side panel, multi-zones

- **What:** Dashboard-only (`apps/responder`). (1) View-report cluster selection selects all members with individual toggle and “n of m”; bulk resolve/reopen applies only to the selected subset via per-report APIs (each audit row as today). (2) Facility popups (not fuel) show a labelled demo phone placeholder — dataset has no verified phone. (3) Report pins drop the score number; each priority keeps its colour and gets a distinct shape (diamond/square/circle/triangle) in map, legend, badge, popup. (4) Toolbar tooltips on hover/focus; primary draw tools (zone→pin→area) separated from secondary (ruler→route→spotlight). (5) Layers moved beside the map in a collapsible side panel. (6) Multiple named non-overlapping watch zones in the same `localStorage` geofence store; display-time zone tags only.
- **Score:** none — display / responder interaction only; no scoring, API, intake, or mobile changes.
- **Storage:** zones remain browser-only (`sahm.geofence.zones`); legacy single ring migrated in place.

## 2026-11-15 — Expo Go needs a reachable API URL (not localhost)

- **What:** For phone testing, `EXPO_PUBLIC_API_URL` must be a public HTTPS base the device can reach (dev tunnel to the local API). Default `http://localhost:3001` leaves reports in `delivery=queued` forever on a real phone even when the home strip says online. Sync/send code unchanged.
- **Why:** after the online-UI fix, reports still showed «بانتظار الإرسال» because the phone could not POST to localhost.
- **Score:** none — ops/config for device testing only.

## 2026-11-15 — Home “online” uses phone network, not API healthz

- **What:** NetInfo no longer probes `${API_URL}/api/healthz` for the home/map “Connected to the internet” flag. That URL often is `localhost:3001` in Expo Go, so the probe failed on a real phone even when Wi‑Fi/cellular worked. Online is again `isConnected === true && isInternetReachable !== false` (native reachability). Sync still uses `API_URL` and the offline queue when the server is unreachable.
- **Why:** false “No connection” while the phone had internet.
- **Score:** none — connectivity UI only; send/queue/scoring unchanged.

## 2026-11-15 — Mobile home status card + location accuracy display

- **What (Part A):** home top chrome is one grouped card (red emergency bar + connection/battery). Design/copy only from an AI-generated mockup used as a visual reference (own icons and colours). Medical tile uses `heart-pulse`. No pending-reports counter on this card. Offline keeps the amber status strip and the existing offline wording; the emergency bar stays red in every state. Battery red at ≤15% and milder amber at ≤30%, matching existing server `BATTERY_LOW` / `BATTERY_MID` bands (dashboard already treats ≤15 as critical).
- **What (Part B):** home status row shows current GPS accuracy in metres with High / Medium / Low words (same Arabic/English as the responder dashboard `acc.*`). Thresholds copied locally as `ACCURACY_HIGH_MAX_M = 20` and `ACCURACY_MEDIUM_MAX_M = 100` with a comment and a test that they must stay aligned with `apps/api-server/src/config.ts` (those server values remain provisional there). Display only: a light Balanced location watch while the home tab is focused; stopped on blur/background; skipped when battery is already in the critical UI band. Does not change send, the extra confirm tap, offline queue/sync, scoring, or API.
- **Score:** none — design and display only.
- **Limits:** accuracy on the home card is not used for priority; a red accuracy label never blocks sending.

## 2026-11-14 — Live map base map selector (Street / Dark / Terrain / Satellite)

- **What:** responders can pick the live-map base tiles: Auto (Street in light theme, Dark in dark theme — unchanged default), Street, Dark, Terrain (`World_Topo_Map`), or Satellite (`World_Imagery`). Choice is stored in `localStorage` (`sahm.baseMap`) with try/catch so a blocked store still works as Auto. Field Focus never loads Satellite; it shows Street and a short note, then restores the stored choice when Field Focus turns off. Zoom caps (measured): Dark `maxNativeZoom` 16; Street 17; Terrain 17; Satellite 18; all `maxZoom` 20 (overzoom stretches the last real tile). Beyond those native levels Esri still returns HTTP 200 with a pale 2521-byte NODATA JPEG — caps avoid requesting it. Coverage sampled at three places only (Muscat, a desert point, Jebel Shams).
- **Why:** operators asked for topographic and imagery context without changing the automatic theme behaviour.
- **Score:** none — display only; no scoring, API, database, or mobile change.
- **Limits:** tiles need internet; imagery detail varies by area (Muscat vs desert vs mountains); public Esri endpoints — **licence to confirm** for use without an ArcGIS subscription (see `docs/attribution.md`).

## 2026-11-13 — Field Focus (low-bandwidth dashboard mode)

- **What:** a toggle persisted in `localStorage` (`apps/responder/src/fieldFocus.tsx`). When on, it calls `setLivePollMs(FIELD_FOCUS_POLL_MS)` so live React Query polls use **60 s** instead of the default **15 s** (`LIVE_POLL_MS` / `FIELD_FOCUS_POLL_MS` in `@sahm/api-client-react`). It also adds a document class for high-contrast chrome.
- **Radar:** `useRainMaps` refreshes the RainViewer catalog every **15 minutes** while Field Focus is on (poll ≥ 60 s), versus every **5 minutes** otherwise. On the live map, the infrared cloud tile URL is set to `null` while Field Focus is on (`LiveMap.tsx`), so cloud tiles are not requested; rain frames still draw when the radar layer is enabled.
- **Why:** cut poll and tile traffic on constrained links without turning the dashboard off.
- **Score:** does not change scoring, priority, or any API weights. Wadis/fuel layers still fetch on map pan (400 ms debounce) when those layers are on — Field Focus does not pause them.
- **Limit:** proxies that are not polled on `livePollMs` (road route is on-demand; wadis/fuel are pan-driven) are unchanged by the toggle.

## 2026-11-13 — Monthly calendar of received counts

- **What:** Overview calendar of reports received per day.
- **Score:** display counts only — no scoring, API, or schema changes.

## 2026-11-13 — Collapsible sidebar

- **What:** shell sidebar collapse/expand for more map width.
- **Score:** UI chrome only — no scoring, API, or data changes.

## 2026-11-13 — Sort by nearest facility

- **What:** list/map sort by distance to the relevant facility kind.
- **Score:** sorting only. Distance-as-a-priority-factor remains the separate frozen decision of 2026-11-08 / 2026-11-11.
- **Limit:** the OpenStreetMap facility list is incomplete in remote areas, so sort order can be wrong there.

## 2026-11-13 — Clear filters control

- **What:** one control clears active map/list filters back to defaults.
- **Score:** display filter only — no scoring or API changes.

## 2026-11-13 — Active viewer lock

- **What:** soft “I am reviewing this” claim stored in process memory (`apps/api-server/src/lib/viewers.ts`). Claims expire after **45 s** without a heartbeat; the drawer sends a heartbeat every **15 s** while the lock is on (`ReportDrawer.tsx`).
- **Score:** does not change scoring or priority.
- **Limit:** lost on process restart; not shared across multiple API instances.

## 2026-11-13 — Resolved-reports layer

- **What:** show resolved reports on the live map; migration `0004_audit_report_index.sql` speeds the latest-resolve lookup.
- **Score:** display only — no score change.
- **Limit:** depends on audit status history being present.

## 2026-11-13 — Heat map layer

- **What:** optional priority-weighted heat layer via leaflet.heat; **off by default**.
- **Score:** display only — does not change any report score or priority.

## 2026-11-13 — Cluster resolve / reopen

- **What:** batch status change via `batch_id` (migration `0003`).
- **Score:** no direct score change; status audit semantics as in Technical Status.
- **Limit:** batch audit rows share one batch id; individual overrides remain per report.

## 2026-11-13 — Disaster analysis (historical compare)

- **What:** independent sidebar section **تحليل الكوارث** / page `/disasters` with day-window compare via `GET /api/disasters/compare?ranges=[...]`. Defaults to **2** windows; responders may add up to **4**. Shows totals, hazard mix, ~5 km density hotspots, priority-weighted severity hotspots (separate ranking), median response time, and a compare map.
- **Response time:** median seconds from report `created_at` to first audit `status_change` `new` → `acknowledged`/`dispatched` (sample size under 3 → null). Not live monitoring and not the audit UI.
- **Score:** read-only analytics — no scoring, priority, or schema changes. PDF export deferred.

## 2026-11-13 — LiveMap timeline day range (from / to)

- **What:** TimelineBar gains local-calendar From/To date inputs that narrow which report stamps feed `timelineHours`. Clear restores the full span (still capped at 72 hours).
- **Score:** display filter only — no scoring, API, or schema changes.

## 2026-11-13 — Remove SAHM logo artwork from responder chrome

- **What:** remove logo assets and BrandLogo; shell and login show text name/subtitle only.
- **Score:** branding only — no scoring, API, or data changes.

## 2026-11-13 — Responder chrome: Scarlet replaces Baby Pink

- **What:** shell accent token `--accent-scarlet` (`#e11d48` / `#ff4d6d` in dark) replaces Baby Pink on brand mark, active nav chip, avatar, and sidebar glow. Palette remains Aqua Jade + Midnight Abyss + Scarlet.
- **Score:** chrome only — no scoring, API, or data changes.

## 2026-11-13 — Weather outlook card (Overview)

- **What:** information-only Overview card fed by `GET /api/weather/outlook` → Open-Meteo forecast (current, next 12 hours, next 6 days). Location is chosen from a wilayat dropdown (`wilayats.json` polygon centre), default **Muscat / مسقط**, remembered in `localStorage`. No browser geolocation.
- **Why wilayat, not GPS:** avoids exposing the responder’s device location to a third party; only rounded wilayat-centre coordinates leave the deployment.
- **Score:** does not change scoring, priority, weather escalation on reports, or any facility distance. Separate files from `weather.ts` / `weatherBands.ts` / `scoring.ts`.
- **Attribution:** Open-Meteo.com, CC BY 4.0; footer on the card and `docs/attribution.md`.

## 2026-11-13 — Mobile guidance text and status progress bar

- **What (mobile UI only):** after a report is saved/sent, and on each non-resolved card in My reports, show one calm line: if the situation gets worse, send a new report; nearby same-hazard reports are grouped and can raise priority. In My reports, show a 4-step bar for `new` → `acknowledged` → `dispatched` → `resolved` (labels: Received / Acknowledged / Team dispatched / Resolved). Queued reports show “Waiting to send” and no bar.
- **Wording:** avoids “merged”, “automatically”, and “confirmed”. Grouping links nearby same-hazard reports within 500 m and 30 min and adds +5 per extra report up to +15; it does not merge reports into one record. The bar shows only statuses recorded by responders via the existing status lookup — no times, names, locations, or “team on the way” copy.
- **Scope:** apps/mobile display and its tests/docs only. No change to what is sent, the queue, sync, location, scoring, API routes, or database.

## 2026-11-13 — Response-time medians on the overview

- **What:** `GET /api/dashboard/summary` adds two read-only fields: median seconds to first action (first `new` → `acknowledged`/`dispatched` in the audit log) and median seconds to resolve (latest `→ resolved` while the report is currently resolved). Shown as two Overview cards.
- **Window:** reports with `received_at` in the last 7 days only.
- **Statistic:** median, not mean. Sample size under 3 → `medianSeconds: null` (UI: “Not enough data”); never invent a fill. Missing timestamps are skipped.
- **Clusters:** resolve events that share a `batch_id` count once, using the lowest report id in that batch, so one cluster resolve click is one sample.
- **Source:** responder-recorded status changes in `sahm_audit_events`. Not field arrival time. Does not change score, priority, status, audit writes, or schema.

## 2026-11-13 — Fuel stations layer

- **What:** live-map information overlay of OpenStreetMap `amenity=fuel` points via Overpass (`GET /api/fuel-stations`) for the rectangle on screen.
- **Source / licence:** OpenStreetMap, ODbL, © OpenStreetMap contributors. OSM data may be incomplete; production should use its own Overpass server.
- **Default:** off until a responder turns it on.
- **Score:** information layer for logistics only — does not change any priority score, distance factor, or the emergency facility list.

## 2026-11-13 — Wadi layer

- **What:** live-map overlay of OSM waterways (`river`, `stream`, `wadi`, `drain`, `ditch`, `canal`, `floodway`) via Overpass through `GET /api/wadis`.
- **Source / licence:** OpenStreetMap, ODbL, © OpenStreetMap contributors.
- **Default:** off until a responder turns it on.
- **Score:** does not change any score.

## 2026-11-13 — Rain and cloud radar layer

- **What:** live-map rain and cloud tiles from RainViewer (past two hours), with play controls when the layer is on.
- **Source / licence:** RainViewer free feed; attribution required (Weather radar © RainViewer).
- **Default:** off until a responder turns it on.
- **Score:** does not change any score.

## 2026-11-13 — Report PDF

- **What:** downloadable one-page PDF of the open report. Shows an internal-use banner, location source and accuracy, and the export time on the delay line.
- **Source / licence:** none beyond the report data already on the dashboard.
- **Default:** on demand from the report drawer.
- **Score:** does not change any score.

## 2026-11-13 — Report spotlight

- **What:** when a report is selected on the live map, dims the rest and lights that report plus nearby emergency facilities.
- **Source / licence:** uses the existing facility list already loaded for the map.
- **Default:** on (toggleable from the map tools).
- **Score:** does not change any score.

## 2026-11-13 — Hour-by-hour timeline

- **What:** below the live map, filters which reports appear by the hour they were created, with play/pause and step controls.
- **Source / licence:** report timestamps already in the dashboard list.
- **Default:** latest hour (shows current reports); play is off until started.
- **Score:** does not change any score.

## 2026-11-13 — Connection-lost banner

- **What:** when the dashboard loses the server connection, a banner shows the time of the last good data and keeps that snapshot on screen.
- **Source / licence:** none.
- **Default:** appears only while the connection is down.
- **Score:** does not change any score.

## 2026-11-11 — Priority weights frozen for the rater evaluation

- **Decision:** the scoring weights in `apps/api-server/src/config.ts` are frozen for the rater evaluation as of this commit. That covers hazard base points, weather points, battery points, cluster points, Arabic text points, the injury-text points, the facility-distance tiers, the priority thresholds, and the cap of 100. They are not adjusted to make this scenario sheet look better.
- **Distances:** every original scenario p01–p30 now has a nearest-facility distance. The kilometres were assigned by a fixed rule before the harness was run, not chosen after looking at the levels. In order, p01–p30 cycle through 2, 8, 20 and 35 km. Six ids were set aside beforehand for the tier edges: p05 = 4.9, p10 = 5, p15 = 14.9, p20 = 15, p25 = 29.9, p30 = 30. Those sit on, and just under, the lower edges in `FACILITY_DISTANCE_TIERS` (5, 15 and 30 km). p31 stays 15 km and p32 stays 5 km. p33–p37 continue the same cycle after p30: 20, 35, 2, 8 and 20 km. The points added at score time come from those tiers (under 5 km = 0, 5 up to under 15 = +5, 15 up to under 30 = +10, 30 or more = +15).
- **Wording:** the rater text names the relevant kind. Medical is a hospital. Fire, flood, landslide and storm are civil defence. Other is the nearest facility of any kind.
- **Status:** no scoring function and no Arabic-module code changed for this sheet.

## 2026-11-11 — Map tools do not change a score

- **Tools:** the live map has four tools: a note pin, a road route, a ruler, and a drawn zone.
- **Note pin:** `POST /api/map-notes` (listed by `GET /api/map-notes`) stores the note as an audit row (`action: map_note`) with the signed-in responder, the time, and the coordinates. The text is trimmed, at most 500 characters, and a NUL is rejected. It does not change a report's score or priority.
- **Road route:** the API asks OSRM for a driving route. With `OSRM_BASE_URL` unset, that is the public demo server `https://router.project-osrm.org`, and the coordinates of the two chosen points are sent. A production deployment would set `OSRM_BASE_URL` to a self-hosted OSRM. The time on the map is an estimate with no live traffic (`≈ {n} min (estimate, no live traffic)`). If OSRM or the network fails, the map says the routing service is unavailable right now. If no road connects the points, the map says so.
- **Ruler:** the distance is a straight line and is labelled "straight-line distance".
- **Zone:** the ring lives in the browser only (`localStorage` keys `sahm.geofence.zone`, `.seen`, `.alerts`). The server does not evaluate it. While the dashboard is closed there is no alert. The first list seen in that browser is a baseline; a later report inside the saved zone is flagged only while the dashboard is open. Refresh keeps the zone.
- **Status:** no scoring, schema, or route-computation change.

## 2026-11-11 — Weather bands follow rain rate and wind speed

- **Decision:** rain and wind are classed separately and the higher level is used. The same points apply to flood, storm, landslide, fire, medical and other.
  - Rain rate: normal under 7.6 mm/h; strong from 7.6 mm/h through 50 mm/h (lower edge inclusive); severe above 50 mm/h.
  - Wind, instantaneous 10 m speed, not gusts: normal under 50 km/h; strong from 50 km/h up to but not including 75 km/h; severe at 75 km/h or more.
  - Points: normal +0, strong +8, severe +15, weather unavailable +3 (was +4).
- **Reading:** Open-Meteo `current.precipitation` is the preceding 15-minute sum in millimetres, not an hourly total. `current.wind_speed_10m` is instantaneous 10 m wind speed in km/h. The stored numbers stay raw. The rain rate is `rainMm * (3600 / 900)`. `RAIN_WINDOW_SECONDS` is 900, matching the Open-Meteo current interval. The interval is not read from the API. Gusts and hourly data are not requested.
- **Reason:** the levels follow WMO precipitation intensity classes and Beaufort-style wind classes. The previous thresholds (rain at or above 2 mm, or wind at or above 35 km/h, both +15) classed light rain as severe.
- **Wording:** the explanation shows the raw 15-minute reading and the hourly rate, for example `Weather: strong: 3.0 mm rain (last 15 min, about 12 mm/h), wind 20 km/h: +8`, then `Weather may delay responders`. Normal weather has no delay note. Unavailable stays `Weather: data unavailable (precaution): +3`, then the same note. A row with no stored reading stays `Weather: not recorded for this report: +0`. Arabic uses the same levels (عادي / قوي / شديد).
- **Status:** weights are provisional, pending supervisor confirmation. Reports already stored are not re-scored and are not modified. A row keeps the level and the points it was saved with.
- **Known limit:** a 15-minute reading extrapolated to an hourly rate can overstate a brief shower.

## 2026-11-10 — A missing weather reading stays missing

- **Decision:** a report stored as `Weather not a factor for this hazard`, or with no weather reading, is shown as `Weather: not recorded for this report` (Arabic: `الطقس: غير مسجّل لهذا البلاغ`) with the points already stored (+0). It is not shown as normal weather. Loading the report list or one report does not fetch weather and does not write the row.
- **Reason:** saving today's weather onto an old report would record the wrong time. Missing data stays missing.
- **Demo:** old demo rows keep "not recorded". Clean the demo data before a demo instead of back-filling.
- **Status:** no score was changed.

## 2026-11-10 — One weather sentence for every hazard type

- **Decision:** the weather line in the priority explanation uses one wording for flood, storm, landslide, fire, medical and other. Points, thresholds and weights are unchanged.
- **Reason:** the separate confirming and delay sentences said the same thing in different words.
- **Wording:** normal weather is `Weather: normal: <rain> mm rain, wind <wind> km/h: +0`. Severe weather is `Weather: severe: <rain> mm rain, wind <wind> km/h: +N`, then `Weather may delay responders` (Arabic: `الطقس قد يؤخر المستجيبين`). An unavailable feed is `Weather: data unavailable (precaution): +4`, then the same note. The note is not shown with normal weather. A cluster re-score uses this wording, including members stored with an older sentence.
- **Status:** no score, threshold or weight was changed.

## 2026-11-10 — Weather applies to every hazard type

- **Decision:** severe weather and an unavailable weather feed change the priority of all six hazard types (flood, storm, landslide, fire, medical, other). Weather is no longer limited to flood, storm and landslide.
- **Reason:** weather slows access for every emergency type. The supervisor's notes list weather as a general factor.
- **Rules (the numbers are the existing ones):**
  - Rain at or above 2 mm, or wind at or above 35 km/h, adds `SEVERE_WEATHER_POINTS` (+15) for every hazard type.
  - A feed failure or a missing/invalid reading adds +4 for every hazard type. The reason is written in the explanation. Missing values are never turned into 0 and are never marked available.
  - Flood, storm and landslide keep the existing explanation wording (the weather confirms the hazard).
  - Fire, medical and other use wording such as `Severe weather (<value>) may delay responders: +N`. When the weather is not severe, the weather line is still shown with +0.
  - The line "Weather is not a factor for this hazard type" is removed.
  - The cap of 100, the thresholds 80 / 60 / 35, and every other factor (hazard base, battery, cluster, Arabic text, injury, distance tiers) are unchanged.
  - When a cluster grows, earlier members are re-scored with this rule. Weather points already stored on a member stay. A member still carrying the old "not a factor" result takes the weather of the new report (same hazard, same place).
- **Status:** no weight was changed. The Arabic module's evaluation numbers are unchanged.

## 2026-11-08 — Nearest-facility distance becomes a priority factor

- **Decision:** distance to the nearest *relevant* facility adds points to the priority score.
- **Reason:** supervisor request.
- **Reverses:** the 2026-11-06 decision that facility distance is information only.
- **Rules (provisional weights, `apps/api-server/src/config.ts`):**
  - Relevant kinds: medical → hospital; fire, flood, landslide, storm → civil-defence + police; other → all kinds.
  - Points: under 5 km = 0; 5 km up to under 15 km = +5; 15 km up to under 30 km = +10; 30 km or more = +15 (lower edge inclusive).
  - Added to hazard, weather, battery, cluster and Arabic text before the cap of 100 and the unchanged thresholds (35 / 60 / 80).
  - The explanation always shows the line (0-point cases too). If no distance can be computed the report gets 0 points and the reason is written; no distance is invented.
- **Known limitation:** the OpenStreetMap list (315 entries, `docs/data/facilities_final.csv`) is incomplete in remote areas, so distance can be overstated there and add points a complete list would not.
- **Status:** weights are provisional, pending supervisor confirmation, and have not been checked against real response times. Reports stored before this change are not re-scored for distance.

## 2026-11-06 — Nearest-facility distance is information only (superseded)

- **Decision:** the 315-entry OSM facility list is used for the responder map and to show the nearest facility; it does not change the score.
- **Superseded by:** the 2026-11-08 entry above.
