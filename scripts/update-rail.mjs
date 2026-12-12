// Saves Irish Rail stopping patterns to data/rail.json, so /api/plan can tell
// which trains on a station's departure board call at your destination, and
// the station list to data/stations.json for the station picker.
//
// The national GTFS timetable has every Irish Rail trip; its trip_short_name
// is the train code the realtime API uses (E162, A131…). GTFS stop IDs aren't
// Irish Rail station codes, so each stop is matched to the nearest station in
// Irish Rail's own list. That list has duplicates at the same spot (Adamstown
// is ADMTN, ADAMF and ADAMS, and ADMTN is mislabelled "Lansdowne Road"); the
// live train movements use the lowest StationId, so that one wins.
//
// If anything fails, the committed snapshot is kept and the build carries on.
import fs from 'node:fs';
import { XMLParser } from 'fast-xml-parser';
import { directory, read, rows, streamLines } from './gtfs.mjs';

const OUT = 'data/rail.json';
const STATIONS_OUT = 'data/stations.json';
const IRISH_RAIL = 'IR';
const STATIONS_URL = 'https://api.irishrail.ie/realtime/realtime.asmx/getAllStationsXML';
// Irish Rail stations closer than this are the same station listed twice.
const SAME_PLACE_KM = 0.25;
// A GTFS stop further than this from any Irish Rail station is left unmatched.
const MATCH_KM = 3;

const minutes = (hms) => {
  const [h, m] = hms.split(':').map(Number);
  return h * 60 + m;
};
const km = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos((a.lat * Math.PI) / 180));
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

async function irishRailStations() {
  const res = await fetch(STATIONS_URL, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Irish Rail stations returned ${res.status}`);
  const xml = new XMLParser({ parseTagValue: false }).parse(await res.text());
  return (xml?.ArrayOfObjStation?.objStation ?? []).map((s) => ({
    code: tidy(s.StationCode),
    id: Number(s.StationId),
    name: tidy(s.StationDesc),
    alias: tidy(s.StationAlias),
    lat: Number(s.StationLatitude),
    lon: Number(s.StationLongitude),
  }));
}

try {
  const started = Date.now();
  const [entries, irStations] = await Promise.all([directory(), irishRailStations()]);
  if (irStations.length < 100) throw new Error(`only ${irStations.length} Irish Rail stations`);
  const [routesTxt, tripsTxt, stopsTxt, calendarTxt, datesTxt] = await Promise.all(
    ['routes.txt', 'trips.txt', 'stops.txt', 'calendar.txt', 'calendar_dates.txt'].map((n) => read(entries, n)),
  );

  const routes = new Set([...rows(routesTxt)].filter((r) => r.agency_id === IRISH_RAIL).map((r) => r.route_id));
  const trips = new Map();
  for (const t of rows(tripsTxt)) {
    if (routes.has(t.route_id) && t.trip_short_name) {
      trips.set(t.trip_id, { code: t.trip_short_name.trim(), service: t.service_id, stops: [] });
    }
  }

  let header;
  await streamLines(entries, 'stop_times.txt', (line) => {
    const cells = line.split(',');
    if (!header) {
      header = Object.fromEntries(cells.map((c, i) => [c, i]));
      return;
    }
    const trip = trips.get(cells[header.trip_id]);
    if (!trip) return;
    trip.stops.push([Number(cells[header.stop_sequence]), cells[header.stop_id], minutes(cells[header.departure_time])]);
  });

  // Match each GTFS stop to an Irish Rail station code.
  const used = new Set();
  for (const t of trips.values()) for (const s of t.stops) used.add(s[1]);
  const stopToCode = {};
  const stations = {};
  for (const s of rows(stopsTxt)) {
    if (!used.has(s.stop_id)) continue;
    const here = { lat: Number(s.stop_lat), lon: Number(s.stop_lon) };
    const byDistance = irStations.map((st) => ({ st, d: km(st, here) })).sort((a, b) => a.d - b.d);
    if (!byDistance.length || byDistance[0].d > MATCH_KM) {
      console.warn(`No Irish Rail station near ${s.stop_name} (${s.stop_id})`);
      continue;
    }
    const cluster = byDistance.filter((x) => km(x.st, byDistance[0].st) < SAME_PLACE_KM).map((x) => x.st);
    const chosen = cluster.reduce((a, b) => (b.id < a.id ? b : a));
    // The most common name in the cluster, so one mislabelled duplicate doesn't win.
    const names = new Map();
    for (const st of cluster) names.set(st.name, (names.get(st.name) ?? 0) + 1);
    const name = [...names].sort((a, b) => b[1] - a[1])[0][0];
    stopToCode[s.stop_id] = chosen.code;
    // Other names people search by: "Donaghmede", "Glasthule", "Naas", "Celbridge".
    const aliases = new Set(
      [s.stop_name, ...cluster.map((st) => st.alias)]
        .map((a) => a.replace(/\b(Stn|Station)\b/g, '').replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim())
        .filter((a) => a && a.toLowerCase() !== name.toLowerCase()),
    );
    stations[chosen.code] ??= { name, lat: chosen.lat, lon: chosen.lon, aliases: [] };
    for (const a of aliases) if (!stations[chosen.code].aliases.includes(a)) stations[chosen.code].aliases.push(a);
  }

  // Trips that share stops and timings are stored once as a pattern; a trip is
  // then its service, pattern and first departure.
  const patterns = [];
  const patternIndex = new Map();
  const trains = {};
  const servicesUsed = new Set();
  for (const trip of trips.values()) {
    trip.stops.sort((a, b) => a[0] - b[0]);
    const stops = trip.stops.filter((s) => stopToCode[s[1]]);
    if (stops.length < 2) continue;
    const start = stops[0][2];
    const pattern = { stops: stops.map((s) => stopToCode[s[1]]), at: stops.map((s) => s[2] - start) };
    const key = JSON.stringify(pattern);
    if (!patternIndex.has(key)) {
      patternIndex.set(key, patterns.length);
      patterns.push(pattern);
    }
    (trains[trip.code] ??= []).push([trip.service, patternIndex.get(key), start]);
    servicesUsed.add(trip.service);
  }

  // Which days each service runs: weekday mask over a date range, plus exceptions.
  const services = {};
  for (const c of rows(calendarTxt)) {
    if (!servicesUsed.has(c.service_id)) continue;
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => c[d]).join('');
    services[c.service_id] = [c.start_date, c.end_date, days];
  }
  const exceptions = {};
  for (const d of rows(datesTxt)) {
    if (!servicesUsed.has(d.service_id)) continue;
    const day = (exceptions[d.date] ??= [[], []]);
    day[d.exception_type === '1' ? 0 : 1].push(d.service_id);
  }

  fs.writeFileSync(OUT, JSON.stringify({ services, exceptions, patterns, trains }));
  const stationList = Object.entries(stations)
    .map(([code, s]) => [code, s.name, Math.round(s.lat * 1e5) / 1e5, Math.round(s.lon * 1e5) / 1e5, s.aliases])
    .sort((a, b) => a[1].localeCompare(b[1]));
  fs.writeFileSync(STATIONS_OUT, JSON.stringify(stationList));
  console.log(
    `Saved ${Object.keys(trains).length} train codes (${trips.size} trips, ${patterns.length} patterns) and ` +
      `${stationList.length} stations to ${OUT} in ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
} catch (err) {
  if (!fs.existsSync(OUT)) fs.writeFileSync(OUT, JSON.stringify({ services: {}, exceptions: {}, patterns: [], trains: {} }));
  if (!fs.existsSync(STATIONS_OUT)) fs.writeFileSync(STATIONS_OUT, '[]');
  console.warn(`Couldn't update the rail timetable (${err.message}); using the committed snapshot.`);
}
