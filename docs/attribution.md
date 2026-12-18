# Attribution

## Emergency facilities

The points in `apps/api-server/src/lib/facilities.json` (315 entries: police,
hospital, civil-defence) are taken from
[OpenStreetMap](https://www.openstreetmap.org/copyright)
(© OpenStreetMap contributors, licensed under the
[Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/)),
with team manual verification for about 12 entries.

Provenance — including verification notes, source and licence columns — is kept
in [`docs/data/facilities_final.csv`](data/facilities_final.csv).

**Do not copy facility coordinates or names from Google Maps** (or any other
source whose terms forbid reuse here).

Distance to the nearest relevant facility is shown in the API and dashboard
**and is a priority factor** (supervisor request, 2026-11-08; see
[`decision-log.md`](decision-log.md)). The OpenStreetMap list is incomplete in
remote areas, so distance can be overstated there. Weights are provisional.

## Map tiles

The responder live map uses Esri ArcGIS Online raster tiles from
`server.arcgisonline.com` (same host family). Responders can pick a base map:

| Style | Service | Default |
| --- | --- | --- |
| Street | `World_Street_Map` | Auto when the dashboard is in light mode |
| Dark | `Canvas/World_Dark_Gray_Base` | Auto when the dashboard is in dark mode |
| Terrain | `World_Topo_Map` | Manual override |
| Satellite | `World_Imagery` | Manual override (blocked while Field Focus is on) |

**Licence to confirm.** Esri’s ArcGIS Online item FAQ
([tou_summary.pdf](https://www.esri.com/content/dam/arcgisonline/docs/tou_summary.pdf),
updated 21 Apr 2025) says items owned by Esri may be used “in conjunction with
Esri software or an ArcGIS Online subscription” and that without Esri software
“you must purchase an ArcGIS Online subscription.” It also forbids systematically
harvesting or redistributing basemap tiles. This prototype does not ship an Esri
SDK or subscription key; free use of these public tile endpoints for a Leaflet
dashboard is therefore **not confirmed**. Production must obtain an ArcGIS Online
/ Location Platform arrangement or switch providers.

**Attribution (required on or near the map).** Per Esri’s citation guidance
([KB 000012040](https://support.esri.com/en-us/knowledge-base/what-is-the-correct-way-to-cite-an-arcgis-online-basema-000012040))
and each service’s `copyrightText` (checked 2026-11-14):

- Street: Sources: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), Esri Korea, Esri (Thailand), NGCC, © OpenStreetMap contributors, and the GIS User Community
- Dark: Sources: Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community
- Terrain: Sources: Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), © OpenStreetMap contributors, and the GIS User Community
- Satellite: Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community

The map Sources control also credits OpenStreetMap contributors (overlays) and
RainViewer (radar).

The mobile “Choose on map” picker shows OpenStreetMap raster tiles via
`GET /api/tiles/{z}/{x}/{y}.png` on the SAHM API, which fetches
`https://tile.openstreetmap.org/{z}/{x}/{y}.png`. Attribution remains
© OpenStreetMap contributors / ODbL. Leaflet itself is separately licensed
(BSD-2-Clause); the mobile app vendors Leaflet 1.9.4 locally. The phone does
not request OSM tile hosts. The API's IP still reaches OSM; this is a prototype
tile relay, not a production tile service.

## Map overlays

- **Wadis and flood channels:** OpenStreetMap waterways via Overpass (`river`,
  `stream`, `wadi`, `drain`, `ditch`, `canal`, `floodway`). ODbL,
  © OpenStreetMap contributors.
- **Fuel stations:** OpenStreetMap `amenity=fuel` nodes and ways via Overpass
  (information layer only). ODbL, © OpenStreetMap contributors. Covered by the
  same OpenStreetMap credit on the map sources button.
- **Rain and cloud radar:** RainViewer free feed (past two hours). Attribution
  required (Weather radar © RainViewer).

## Weather outlook

The Overview “Weather outlook” card uses the
[Open-Meteo](https://open-meteo.com/) forecast API
(`https://api.open-meteo.com/v1/forecast`), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Only the wilayat
centre coordinates (rounded to two decimals) are sent. The card is information
only and does not change any report score or priority. The route is rate-limited
per signed-in responder (30 requests/minute); see [`threat-model.md`](threat-model.md).

## Road routing (OSRM)

Live-map driving routes use OSRM via `GET /api/road-route`
(`apps/api-server/src/lib/road-route.ts`). Default base URL when `OSRM_BASE_URL`
is unset: `https://router.project-osrm.org` (public demo; usage is subject to
that service’s limits and availability; production should set `OSRM_BASE_URL` to
a self-hosted instance). The OSRM backend is
[BSD-2-Clause](https://github.com/Project-OSRM/osrm-backend). Route geometry is
derived from **OpenStreetMap** data (© OpenStreetMap contributors, **ODbL**).
Two chosen coordinates are sent to the router; no report text or account id is
included in the OSRM request. The API rate-limits this route to 30 requests per
responder per minute.

## Heat map library

The optional live-map heat layer uses **leaflet.heat** **0.2.0**
([BSD-2-Clause](https://github.com/Leaflet/Leaflet.heat), Copyright Vladimir
Agafonkin). Display-only; the layer stays off until a responder enables it. It
does not change any report score or priority.

## UI libraries (responder dashboard)

Primitives under `apps/responder/src/components/ui/` follow the
[shadcn/ui](https://ui.shadcn.com/) pattern: components are **copied into this
repository** (not loaded as an npm package). Upstream repository licence
(`LICENSE.md` on [shadcn-ui/ui](https://github.com/shadcn-ui/ui), verified
2026-11-13): **MIT**.

Supporting packages (from installed `LICENSE` / `package.json` licence fields):

| Library | Version in use | Licence |
| --- | --- | --- |
| lucide-react | 0.468.0 | ISC |
| @radix-ui/react-* (checkbox, label, select, slot) | various | MIT |
| class-variance-authority | 0.7.1 | Apache-2.0 |
| clsx | 2.1.1 | MIT |
| tailwind-merge | 3.7.0 | MIT |
