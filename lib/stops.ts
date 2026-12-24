import 'server-only';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { routeInfo, routeKey } from './buses';
import type { BusStop, RouteReliability, StopBoard, StopDeparture } from './journeys';
import { luasBoard, searchLuas } from './luas';
import { ntaFeed } from './nta';
import { irishNow } from './plan';
import { previousDay, serviceDayStart } from './time';
import { RECORDER } from './train';

// Bus stop search and departures. The timetable is data/stops.json, built by
// scripts/update-stops.mjs at build time (it's too big to commit). Live delays
// come from NTA's TripUpdates feed, matched to timetabled trips by route,
// direction, start time and date, because realtime trip IDs change whenever
// the timetable is republished.

type Service = { days: string; from: string; to: string; add: string[]; remove: string[] } | null;
type Timetable = {
  stops: [id: string, code: string, name: string, lat: number, lon: number][];
  stopIds: string[];
  routes: string[];
  headsigns: string[];
  services: Service[];
  /** [stop indexes, seconds from each stop to the next]. */
  patterns: [number[], number[]][];
  /** [pattern, route, direction, headsign, service, start times as gaps]. */
  trips: [number, number, number, number, number, number[]][];
};

type Index = {
  t: Timetable;
  byCode: Map<string, number>;
  byId: Map<string, number>;
  /** GTFS stop ID -> its index in stopIds, which patterns refer to. */
  stopIndex: Map<string, number>;
  /** Stop index (in stopIds) -> [pattern, position] for every pattern calling there. */
  calls: Map<number, [number, number][]>;
  /** Pattern -> trip groups. */
  groups: Map<number, number[]>;
  /** Pattern -> seconds from its first stop to each stop. */
  offsets: number[][];
  routesAt: Map<number, string[]>;
};

let loading: Promise<Index | null> | undefined;

async function load(): Promise<Index | null> {
  try {
    const t = JSON.parse(await readFile(path.join(process.cwd(), 'data', 'stops.json'), 'utf8')) as Timetable;
    if (!t.stops.length) return null;
    const stopIndex = new Map(t.stopIds.map((id, i) => [id, i]));
    const calls = new Map<number, [number, number][]>();
    const offsets = t.patterns.map(([, gaps]) => {
      const o = [0];
      for (const g of gaps) o.push(o[o.length - 1] + g);
      return o;
    });
    t.patterns.forEach(([stops], p) =>
      stops.forEach((s, pos) => {
        const list = calls.get(s) ?? [];
        list.push([p, pos]);
        calls.set(s, list);
      }),
    );
    const groups = new Map<number, number[]>();
    t.trips.forEach((g, i) => {
      const list = groups.get(g[0]) ?? [];
      list.push(i);
      groups.set(g[0], list);
    });
    const routesAt = new Map<number, string[]>();
    for (const [s, list] of calls) {
      const names = new Set<string>();
      for (const [p] of list) for (const g of groups.get(p) ?? []) names.add(routeInfo(t.routes[t.trips[g][1]])?.name ?? '');
      names.delete('');
      routesAt.set(s, [...names].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })));
    }
    return {
      t,
      byCode: new Map(t.stops.map((s, i) => [s[1], i])),
      byId: new Map(t.stops.map((s, i) => [s[0], i])),
      stopIndex,
      calls,
      groups,
      offsets,
      routesAt,
    };
  } catch (err) {
    console.warn(`Bus stops unavailable: ${(err as Error).message}`);
    return null;
  }
}

export const index = () => (loading ??= load());

export class StopError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function toStop(ix: Index, i: number): BusStop {
  const [id, code, name, lat, lon] = ix.t.stops[i];
  const s = ix.stopIndex.get(id);
  return { id, code, name, lat, lon, routes: s === undefined ? [] : (ix.routesAt.get(s) ?? []) };
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Stops by number (exact first, then starting with it) or by name (every word must match). */
export async function searchStops(query: string, limit = 8): Promise<BusStop[]> {
  const ix = await index();
  if (!ix) throw new StopError('Bus stops aren’t available right now.', 503);
  const q = fold(query.trim());
  if (!q) return [];
  const found: number[] = [];
  if (/^\d+$/.test(q)) {
    const exact = ix.byCode.get(q);
    if (exact !== undefined) found.push(exact);
    for (let i = 0; i < ix.t.stops.length && found.length < limit; i++) {
      if (i !== exact && ix.t.stops[i][1].startsWith(q)) found.push(i);
    }
  } else {
    const words = q.split(/\s+/);
    const starts: number[] = [];
    const rest: number[] = [];
    ix.t.stops.forEach(([, , name], i) => {
      const n = fold(name);
      if (!words.every((w) => n.includes(w))) return;
      (n.startsWith(words[0]) ? starts : rest).push(i);
    });
    found.push(...starts, ...rest);
  }
  const luas = searchLuas(query, 3);
  return [...luas, ...found.slice(0, limit - luas.length).map((i) => toStop(ix, i))];
}

export function runsOn(s: Service, date: string) {
  if (!s) return false;
  if (s.remove.includes(date)) return false;
  if (s.add.includes(date)) return true;
  if (date < s.from || date > s.to) return false;
  const dow = (new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8))).getUTCDay() + 6) % 7;
  return s.days[dow] === '1';
}

const seconds = (hms: string) => {
  const [h, m, s] = hms.split(':').map(Number);
  return h * 3600 + m * 60 + (s || 0);
};

type TripUpdate = {
  trip: { route_id?: string; direction_id?: number; start_time?: string; start_date?: string; schedule_relationship?: string };
  stop_time_update?: { stop_sequence?: number; stop_id?: string; arrival?: { delay?: number }; departure?: { delay?: number } }[];
};
type VehicleEntity = {
  vehicle?: { trip?: { route_id?: string; direction_id?: number; start_time?: string; start_date?: string }; vehicle?: { id?: string } };
};

const tripKey = (route: string, dir: number, start: number, date: string) => `${routeKey(route)}|${dir}|${start}|${date}`;

/** Live trip updates and reporting buses, keyed by tripKey. Null if the feeds can't be read. */
async function live() {
  try {
    const [updates, vehicles] = await Promise.all([
      ntaFeed<{ entity?: { trip_update?: TripUpdate }[] }>('TripUpdates'),
      ntaFeed<{ entity?: VehicleEntity[] }>('Vehicles'),
    ]);
    const byTrip = new Map<string, TripUpdate>();
    for (const e of updates.data.entity ?? []) {
      const u = e.trip_update;
      const t = u?.trip;
      if (!u || !t?.route_id || !t.start_time || !t.start_date) continue;
      byTrip.set(tripKey(t.route_id, t.direction_id ?? 0, seconds(t.start_time), t.start_date), u);
    }
    const busByTrip = new Map<string, string>();
    for (const e of vehicles.data.entity ?? []) {
      const t = e.vehicle?.trip;
      const id = e.vehicle?.vehicle?.id;
      if (!id || !t?.route_id || !t.start_time || !t.start_date) continue;
      busByTrip.set(tripKey(t.route_id, t.direction_id ?? 0, seconds(t.start_time), t.start_date), `bus:${id}`);
    }
    return { byTrip, busByTrip, at: Math.max(updates.at, vehicles.at) };
  } catch {
    return null;
  }
}

/** The delay at a stop: its own update, else the last one before it (delays carry forward), else the first. */
function delayAt(u: TripUpdate, stopId: string, position: number) {
  const list = [...(u.stop_time_update ?? [])].sort((a, b) => (a.stop_sequence ?? 0) - (b.stop_sequence ?? 0));
  const own = list.find((x) => x.stop_id === stopId);
  const pick = own ?? list.filter((x) => (x.stop_sequence ?? 0) <= position + 1).pop() ?? list[0];
  return pick?.departure?.delay ?? pick?.arrival?.delay;
}

const WINDOW_BEFORE = 2 * 60; // still show a bus due a couple of minutes ago
const WINDOW_AFTER = 2 * 3600;
const MAX_DEPARTURES = 15;
/** How long after a trip's first departure it may still be untracked before it's flagged. */
const GHOST_GRACE = 5 * 60;

/** Next departures from a stop, by stop number, GTFS stop ID or "luas:" and a Luas stop code. */
export async function stopBoard(ref: string): Promise<StopBoard> {
  if (ref.startsWith('luas:')) {
    const board = await luasBoard(ref);
    if (!board) throw new StopError(`No Luas stop ${ref.slice(5)}.`, 404);
    return board;
  }
  const ix = await index();
  if (!ix) throw new StopError('Bus stops aren’t available right now.', 503);
  const i = ix.byCode.get(ref) ?? ix.byId.get(ref);
  if (i === undefined) throw new StopError(`No bus stop ${ref}.`, 404);
  const stop = toStop(ix, i);
  const s = ix.stopIndex.get(stop.id);

  const nowMs = Date.now();
  const today = irishNow().date;
  const feeds = await live();
  const departures: StopDeparture[] = [];

  // Today's service day, and yesterday's for trips that run past midnight.
  for (const date of [previousDay(today), today]) {
    const dayStart = serviceDayStart(date);
    const lo = (nowMs - dayStart) / 1000 - WINDOW_BEFORE - 30 * 60; // a bus up to 30 min late may still be coming
    const hi = (nowMs - dayStart) / 1000 + WINDOW_AFTER;
    for (const [p, pos] of s === undefined ? [] : (ix.calls.get(s) ?? [])) {
      const offset = ix.offsets[p][pos];
      for (const g of ix.groups.get(p) ?? []) {
        const [, r, dir, h, svc, gaps] = ix.t.trips[g];
        if (!runsOn(ix.t.services[svc], date)) continue;
        let start = 0;
        for (const gap of gaps) {
          start += gap;
          const at = start + offset;
          if (at < lo) continue;
          if (at > hi) break;
          const routeId = ix.t.routes[r];
          const info = routeInfo(routeId);
          const key = tripKey(routeId, dir, start, date);
          const u = feeds?.byTrip.get(key);
          const delay = u ? delayAt(u, stop.id, pos) : undefined;
          const scheduled = dayStart + at * 1000;
          const vehicle = feeds?.busByTrip.get(key);
          // A trip that should have left its first stop a few minutes ago with
          // no bus reporting for it is likely not running. Trip updates don't
          // count: NTA publishes them for trips that haven't started yet.
          const started = nowMs > dayStart + (start + GHOST_GRACE) * 1000;
          const tracking = !feeds ? undefined : vehicle ? 'live' : started ? 'missing' : undefined;
          const expected = delay === undefined ? undefined : scheduled + delay * 1000;
          if ((expected ?? scheduled) < nowMs - WINDOW_BEFORE * 1000) continue;
          departures.push({
            route: info?.name ?? routeId.split(/[\s_]/)[1] ?? routeId,
            to: ix.t.headsigns[h],
            operator: info?.operator,
            scheduled,
            expected,
            cancelled: u?.trip.schedule_relationship === 'CANCELED' || undefined,
            vehicle,
            tracking,
          });
        }
      }
    }
  }
  const reliability = s === undefined ? undefined : await stopReliability(ix, s, today).catch(() => undefined);
  departures.sort((a, b) => (a.expected ?? a.scheduled) - (b.expected ?? b.scheduled));
  return {
    stop,
    departures: departures.slice(0, MAX_DEPARTURES),
    live: Boolean(feeds),
    updated: new Date(feeds?.at ?? nowMs).toISOString(),
    reliability,
  };
}

// ---------------------------------------------------------------- ghost buses

const RELIABILITY_DAYS = 7;
/** A route needs this many trips with samples before its figure is shown. */
const MIN_TRIPS = 10;
/** A trip only counts if the recorder sampled the feed at least this often while it ran. */
const MIN_SAMPLES = 2;
/** Whether the recorder read the feed often enough between two epoch seconds. `samples` is sorted. */
export function sampler(samples: number[]) {
  return (from: number, to: number) => {
    let lo = 0;
    let hi = samples.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (samples[mid] < from) lo = mid + 1;
      else hi = mid;
    }
    return lo + MIN_SAMPLES <= samples.length && samples[lo + MIN_SAMPLES - 1] <= to;
  };
}

/** One bus stop's reliability on its own, for the commute report. */
export async function reliabilityAt(ref: string) {
  const ix = await index();
  const i = ix?.byCode.get(ref) ?? ix?.byId.get(ref);
  if (!ix || i === undefined) throw new StopError(`No bus stop ${ref}.`, 404);
  const s = ix.stopIndex.get(ix.t.stops[i][0]);
  return { stop: toStop(ix, i), reliability: s === undefined ? undefined : await stopReliability(ix, s, irishNow().date) };
}

const reliabilityCache = new Map<number, { at: number; value: StopBoard['reliability'] }>();

/**
 * For each route at a stop: of the timetabled trips calling there in the last
 * week that finished while the recorder was sampling NTA's feed, how many had
 * a bus reporting. Trips with no bus are ghosts, or buses that ran without
 * tracking; riders can't tell the difference either.
 */
async function stopReliability(ix: Index, s: number, today: string): Promise<StopBoard['reliability']> {
  const hit = reliabilityCache.get(s);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.value;

  const dates: string[] = [];
  for (let d = today, i = 0; i < RELIABILITY_DAYS; i++, d = previousDay(d)) dates.push(d);
  const calls = ix.calls.get(s) ?? [];
  const routeIds = new Set<string>();
  for (const [p] of calls) for (const g of ix.groups.get(p) ?? []) routeIds.add(ix.t.routes[ix.t.trips[g][1]]);
  if (!routeIds.size) return undefined;

  const res = await fetch(
    `${RECORDER}/bus-trips?dates=${dates.join(',')}&routes=${encodeURIComponent([...routeIds].join(','))}`,
    { signal: AbortSignal.timeout(2500), next: { revalidate: 300 } },
  );
  if (!res.ok) return undefined;
  const { seen, samples } = (await res.json()) as { seen: Record<string, string[]>; samples: number[] };
  const seenSets = Object.fromEntries(Object.entries(seen).map(([d, keys]) => [d, new Set(keys)]));
  const sampled = sampler(samples);

  const nowS = Date.now() / 1000;
  const byRoute = new Map<string, RouteReliability>();
  for (const date of dates) {
    const dayStart = serviceDayStart(date) / 1000;
    for (const [p] of calls) {
      const duration = ix.offsets[p][ix.offsets[p].length - 1] + 60;
      for (const g of ix.groups.get(p) ?? []) {
        const [, r, dir, , svc, gaps] = ix.t.trips[g];
        if (!runsOn(ix.t.services[svc], date)) continue;
        const routeId = ix.t.routes[r];
        const name = routeInfo(routeId)?.name ?? routeId;
        const entry = byRoute.get(name) ?? { route: name, expected: 0, tracked: 0 };
        let start = 0;
        for (const gap of gaps) {
          start += gap;
          const from = dayStart + start;
          const to = from + duration;
          if (to > nowS || !sampled(from, to)) continue;
          entry.expected++;
          if (seenSets[date]?.has(`${routeKey(routeId)}|${dir}|${start}`)) entry.tracked++;
        }
        byRoute.set(name, entry);
      }
    }
  }
  const routes = [...byRoute.values()]
    .filter((r) => r.expected >= MIN_TRIPS)
    .sort((a, b) => a.tracked / a.expected - b.tracked / b.expected);
  const value = routes.length && samples.length
    ? { days: RELIABILITY_DAYS, since: new Date(samples[0] * 1000).toISOString(), routes }
    : undefined;
  reliabilityCache.set(s, { at: Date.now(), value });
  return value;
}
