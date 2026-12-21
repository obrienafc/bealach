# Bealach

**Ireland's trains and buses, live on a map.**

Bealach (Irish for "way" or "route", said *BAL-ukh*) shows every Irish Rail,
DART and commuter train moving right now, with how late it's running, where it
was last seen and its next stop. Add a free NTA key and over a thousand Dublin
Bus, Bus Éireann and Go-Ahead buses appear too, along with every Luas tram.

[![Bealach planning Dublin Connolly to Howth Junction: the next DARTs and a commuter train with live arrival times, beside a map of Ireland's trains and buses](docs/screenshot.png)](docs/screenshot.png)

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fobrienafc%2Fbealach&project-name=bealach&env=NTA_API_KEY&envDescription=Optional%3A%20free%20key%20from%20developer.nationaltransport.ie%20for%20buses%20and%20Luas&envLink=https%3A%2F%2Fdeveloper.nationaltransport.ie)

## Features

- **Which train gets me there.** Pick two stations and see the trains leaving
  in the next 90 minutes that actually stop at your destination, sorted by
  when they arrive there, with live delays. Expresses that pass your station
  are left out, and a faster later train comes first. After the last train,
  the next ones come from the timetable.
- **Journeys with a change.** When no train goes direct (Connolly to
  Tullamore), Bealach finds the fastest way with changes, including the Luas
  Red Line between Connolly and Heuston, and shows each leg with live times
  and a warning when a delay makes a connection tight.
- **Saved journeys.** Star a pair and Bealach opens on it, the right way
  round for the time of day: out in the morning, back in the evening.
- **Nearest station** from your location, and a link per journey
  (`?from=CNLLY&to=HWTHJ`). Installable to your home screen.
- **Live positions** refreshed every 20 seconds, gliding from one report to
  the next so you can see which train went where.
- **Delays at a glance.** Each train shows minutes late or early, its last
  station and next stop. The list view sorts the most delayed first.
- **Search** by train code, route number or station: "Cork", "E868", "46A".
- **Follow a train** to keep it centred as it moves, and share a link straight
  to it (`?v=train:A807`).
- **Light, dark or system appearance**, with a matching map.
- **Every state handled:** loading, no trains overnight, a delayed feed, and
  the feed being down, with the last good positions kept on screen.
- **Accessible:** the list view gives a text alternative to the map, mode
  colours are colour-blind safe and always paired with a label, and gliding
  turns off with reduced motion.

## Data

| Layer | Source | Key |
| ----- | ------ | --- |
| Trains (DART, Commuter, Intercity) | [Irish Rail realtime API](https://api.irishrail.ie/realtime/) | None |
| Buses (Dublin Bus, Bus Éireann, Go-Ahead) | [NTA GTFS-Realtime](https://developer.nationaltransport.ie) vehicle positions | Free, set `NTA_API_KEY` |
| Luas | NTA GTFS-Realtime trip updates, plus the timetable | Same key |
| Route names and destinations | NTA GTFS timetable, read at build time | None |
| Map | [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, © OpenStreetMap contributors | None |

Bus positions are GPS, refreshed about every 30 seconds; buses that haven't
reported for 10 minutes are hidden. Irish Rail reports where each train last
checked in, usually a station, rather than GPS.

Luas trams don't publish their location at all. NTA's trip updates do give
each tram's delay, so Bealach takes the timetable, shifts it by that delay,
and places the tram between the two stops it should be between right now.
Tram cards say their position is estimated. Trains therefore move in hops between stations, and Bealach glides
them along so the motion is easy to follow.

## How it works

- **`recorder/`** is a Cloudflare Worker that saves every Irish Rail train's
  scheduled and actual times to D1 each minute, building punctuality history.
  See [recorder/README.md](recorder/README.md).
- **`/api/stops?q=1358`** finds bus stops by name or pole number, and
  **`/api/stop?id=1358`** lists the next buses from one, with live delays
  from NTA's TripUpdates matched by route, direction and start time.
  `scripts/update-stops.mjs` builds the timetable (`data/stops.json`, ~14 MB,
  not committed) from the national GTFS feed before each build; run it once
  locally before `npm run dev`.
- **`/api/station?code=TARA`** gives one station's live board from Irish
  Rail, with what the station has and a photo from `data/station-info.json`.
  `node scripts/update-stations.mjs` (run by hand) reduces each station page
  on irishrail.ie to yes/no facts and finds a Wikimedia Commons photo via
  Wikidata. Irish Rail's own text and photos aren't copied: its terms of use
  forbid reproducing them, so the app links to the station page instead.
- **Ghost buses**: the recorder also reads NTA's vehicle positions every
  three minutes and saves which timetabled bus trips had a bus reporting
  (`bus_trips`, with each sample's time in `bus_samples`). A stop's board
  flags a departure "Not tracking" once it's 5 minutes past its first stop
  with no bus, and shows each route's share of buses that showed up over
  the last 7 days. The Worker needs the NTA key as a secret:
  `wrangler secret put NTA_API_KEY`.
- **Bus details** (fleet number, model, features) come from
  `data/fleet.json`, a snapshot of bustimes.org's vehicle records made by
  `node scripts/update-fleet.mjs`, run by hand now and then.
- **Changes** are found by `lib/connections.ts` with the connection scan
  algorithm over every train running today, then a backward pass so each
  option leaves as late as it can for the same arrival. Waits over three
  hours (overnight) aren't offered.
- **`/api/plan?from=CNLLY&to=HWTHJ`** reads Irish Rail's departure board for
  the first station. The timetable (`data/rail.json`) says which of those
  trains call at the second; the first few, and any the timetable doesn't
  know, are checked against Irish Rail's live movements for that train,
  which give the expected arrival. `scripts/update-rail.mjs` builds
  `data/rail.json` and `data/stations.json` from the national GTFS timetable,
  whose `trip_short_name` is Irish Rail's train code, and matches each GTFS
  stop to the nearest Irish Rail station code.
- **`/api/trains`** and **`/api/buses`** fetch the upstream feeds and return a
  compact list of vehicles. Responses are cached on the CDN for 15–20 seconds,
  so every visitor shares one upstream request. A slow or failed upstream
  serves the last copy instead of blocking.
- **NTA's rate limit** is about 3 calls a minute per key, shared across
  feeds, so `lib/nta.ts` calls buses every 45 seconds and Luas every 90 at
  most per server, shares
  in-flight requests, honours `Retry-After`, and serves the last good copy if
  NTA says no.
- **The timetable** is the national GTFS zip, about 150 MB. Before each build,
  `scripts/update-routes.mjs` reads route names and destinations, and
  `scripts/update-luas.mjs` streams `stop_times.txt` (450 MB unzipped) keeping
  only Luas rows. Both use HTTP range requests, so nothing else is downloaded.
  If either fails, the committed snapshot in `data/` is used.
- **The map** is [MapLibre GL](https://maplibre.org). Its page code and web
  worker must be the exact same build, so both are served unbundled from
  `public/maplibre/<version>/` (copied on install by
  `scripts/copy-maplibre.mjs`).

## Run it

```bash
npm install
npm run dev
```

Buses and Luas need an NTA key: register at
[developer.nationaltransport.ie](https://developer.nationaltransport.ie),
subscribe to the GTFS-R API, and set it as `NTA_API_KEY` (in `.env.local`, or
in your host's environment variables). No rebuild is needed; buses appear on
the next page load. Node 20+.

## License

[AGPL-3.0](LICENSE). You can use, modify and self-host Bealach freely. If you
run a modified version as a public service, you must share its source code
under the same licence.

Sister projects: [Glyphyard](https://github.com/obrienafc/glyphyard) (self-hosted
Google Fonts) and [Spillcheck](https://github.com/obrienafc/spillcheck) (see
every third party a website talks to).
