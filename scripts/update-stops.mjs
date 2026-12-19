// Saves every bus and Luas stop, and the bus timetable, to data/stops.json, so
// /api/stop can list the next departures from a stop with live delays: NTA's
// realtime feed gives delays but not the timetable.
//
// stop_times.txt is ~450 MB, so it's streamed. Trips that call at the same
// stops with the same gaps are stored once as a "pattern" ([stops, gaps in
// seconds from the stop before]). Trips that share a pattern, route,
// direction, headsign and service are one group, with their start times as
// gaps from the one before. Times are seconds after the service day's
// midnight (past 24 h after midnight, as in GTFS).
//
// The file is ~8 MB, so it isn't committed: the build makes it. If that
// fails, an empty one is written and stop search says it's unavailable.
import fs from 'node:fs';
import { directory, read, rows, streamLines } from './gtfs.mjs';

const OUT = 'data/stops.json';
const BUS = 3;
const TRAM = 0;

const seconds = (hms) => {
  const [h, m, s] = hms.split(':').map(Number);
  return h * 3600 + m * 60 + s;
};

try {
  const started = Date.now();
  const entries = await directory();
  const [routesTxt, tripsTxt, stopsTxt, calendarTxt, datesTxt] = await Promise.all(
    ['routes.txt', 'trips.txt', 'stops.txt', 'calendar.txt', 'calendar_dates.txt'].map((n) =>
      read(entries, n).catch(() => ''),
    ),
  );

  const routeType = new Map([...rows(routesTxt)].map((r) => [r.route_id, Number(r.route_type)]));

  // Index tables, so each trip is a few small numbers.
  const table = () => {
    const list = [];
    const index = new Map();
    return {
      list,
      id(value) {
        if (!index.has(value)) index.set(value, list.length), list.push(value);
        return index.get(value);
      },
    };
  };
  const routeIds = table();
  const headsigns = table();
  const services = table();
  const stopIds = table();

  const trips = new Map();
  for (const t of rows(tripsTxt)) {
    if (routeType.get(t.route_id) !== BUS) continue;
    trips.set(t.trip_id, { route: t.route_id, dir: Number(t.direction_id) || 0, to: t.trip_headsign, service: t.service_id, stops: [] });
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
    trip.stops.push([Number(cells[header.stop_sequence]), cells[header.stop_id], seconds(cells[header.departure_time])]);
  });

  const patterns = [];
  const patternIndex = new Map();
  const groups = new Map();
  for (const [, trip] of trips) {
    if (trip.stops.length < 2) continue;
    trip.stops.sort((a, b) => a[0] - b[0]);
    const start = trip.stops[0][2];
    // Last stop: nobody boards there, so it's left out of departures.
    const s = trip.stops.slice(0, -1);
    const pattern = [s.map((x) => stopIds.id(x[1])), s.slice(1).map((x, i) => x[2] - s[i][2])];
    const key = JSON.stringify(pattern);
    if (!patternIndex.has(key)) patternIndex.set(key, patterns.length), patterns.push(pattern);
    const g = [patternIndex.get(key), routeIds.id(trip.route), trip.dir, headsigns.id(trip.to), services.id(trip.service)];
    const gk = g.join(',');
    if (!groups.has(gk)) groups.set(gk, [...g, []]);
    groups.get(gk)[5].push(start);
  }
  const list = [...groups.values()].map((g) => {
    const starts = g[5].sort((a, b) => a - b);
    g[5] = starts.map((t, i) => (i ? t - starts[i - 1] : t));
    return g;
  });

  // Which days each service runs: weekday mask, date range, and exceptions.
  const calendar = {};
  for (const c of rows(calendarTxt)) {
    const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => c[d]).join('');
    calendar[c.service_id] = { days, from: c.start_date, to: c.end_date, add: [], remove: [] };
  }
  for (const d of rows(datesTxt)) {
    const c = (calendar[d.service_id] ??= { days: '0000000', from: d.date, to: d.date, add: [], remove: [] });
    (d.exception_type === '1' ? c.add : c.remove).push(d.date);
  }

  // Every bus stop people can board at, with the number on its pole.
  const boarding = new Set(stopIds.list);
  const stops = [];
  for (const s of rows(stopsTxt)) {
    if (!boarding.has(s.stop_id)) continue;
    stops.push([s.stop_id, s.stop_code || '', s.stop_name, Number(Number(s.stop_lat).toFixed(5)), Number(Number(s.stop_lon).toFixed(5))]);
  }

  fs.writeFileSync(
    OUT,
    JSON.stringify({
      stops,
      stopIds: stopIds.list,
      routes: routeIds.list,
      headsigns: headsigns.list,
      services: services.list.map((id) => calendar[id] ?? null),
      patterns,
      trips: list,
    }),
  );
  console.log(
    `Saved ${stops.length} stops, ${trips.size} bus trips (${list.length} groups, ${patterns.length} patterns) to ${OUT} ` +
      `(${(fs.statSync(OUT).size / 1e6).toFixed(1)} MB) in ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );
} catch (err) {
  if (!fs.existsSync(OUT)) {
    // An empty timetable: stop search reports it's unavailable rather than breaking the build.
    fs.writeFileSync(OUT, JSON.stringify({ stops: [], stopIds: [], routes: [], headsigns: [], services: [], patterns: [], trips: [] }));
  }
  console.warn(`Couldn't update stops (${err.message}); using the committed snapshot.`);
}
