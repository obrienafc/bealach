import 'server-only';
import { XMLParser } from 'fast-xml-parser';
import holidays from '@/data/rail-holidays.json';
import railJson from '@/data/rail.json';
import stationsJson from '@/data/stations.json';
import { connections } from './connections';
import { diversion, missed } from './diversions';
import type { Journey, Plan, Station, StationTrain } from './journeys';

// "Which train gets me from A to B?" Irish Rail's departure board for A lists
// every train due in the next 90 minutes, but only says where each one ends,
// not whether it calls at B: an Enterprise passes Howth Junction, and some
// commuters skip DART stations. So:
//
// 1. The timetable (data/rail.json, from scripts/update-rail.mjs) says which
//    of those trains call at B after A, without any further requests.
// 2. The first few, plus any the timetable doesn't know (specials, changed
//    workings), are checked against Irish Rail's live movements for that
//    train, which also give the expected arrival at B.
// 3. Results are sorted by arrival at B, since a later express can get there first.

const BASE = 'https://api.irishrail.ie/realtime/realtime.asmx';
const WINDOW_MINS = 90;
/** Trains whose live movements are fetched per request. */
const LIVE_LOOKUPS = 6;
const BOARD_FRESH = 20_000;
const MOVEMENTS_FRESH = 30_000;

export type Rail = {
  services: Record<string, [start: string, end: string, days: string]>;
  exceptions: Record<string, [added: string[], removed: string[]]>;
  patterns: { stops: string[]; at: number[] }[];
  trains: Record<string, [service: string, pattern: number, start: number][]>;
};
export const RAIL = railJson as unknown as Rail;
export const STATIONS = stationsJson as unknown as Station[];
const STATION_CODES = new Set(STATIONS.map((s) => s[0]));

const parser = new XMLParser({
  parseTagValue: false,
  isArray: (name) => name === 'objStationData' || name === 'objTrainMovements',
});
export const text = (v: unknown) => String(v ?? '').trim();

// ---------------------------------------------------------------- time

/** "HH:MM" or "HH:MM:SS" to minutes after midnight; null for blanks and Irish Rail's "00:00:00" placeholder. */
export function mins(hm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hm);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return hm.startsWith('00:00:00') ? null : v;
}
/** Puts a clock time on the same day as `ref`, so 00:10 after 23:50 reads as 24:10. */
export function after(t: number, ref: number) {
  while (t < ref - 12 * 60) t += 1440;
  while (t > ref + 12 * 60) t -= 1440;
  return t;
}
export const clock = (t: number) => {
  const m = ((Math.round(t) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Today in Ireland as YYYYMMDD, Monday = 0, and minutes since midnight. */
export function irishNow(at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Dublin',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}${parts.month}${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
export function shiftDate(yyyymmdd: string, days: number) {
  const d = new Date(Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8) + days));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Irish Rail's "12 Dec 2026" to YYYYMMDD. */
function boardDate(s: string) {
  const [d, mon, y] = s.trim().split(/\s+/);
  const m = MONTHS.indexOf((mon ?? '').toLowerCase()) + 1;
  return m ? `${y}${String(m).padStart(2, '0')}${d.padStart(2, '0')}` : null;
}

type Holiday = { like?: string | null; until?: number };
const HOLIDAYS = holidays.days as Record<string, Holiday>;

/**
 * Does this service run on `date`? The national timetable has normal trains
 * all through Christmas, so data/rail-holidays.json says which days have none,
 * run another day's timetable, or stop early (for a train starting at `start`).
 */
export function runsOn(service: string, date: string, start = 0): boolean {
  const holiday = HOLIDAYS[date];
  if (holiday?.like === null) return false;
  if (holiday?.until !== undefined && start > holiday.until) return false;
  if (holiday?.like) return runsOn(service, holiday.like, start);
  const ex = RAIL.exceptions[date];
  if (ex?.[1].includes(service)) return false;
  if (ex?.[0].includes(service)) return true;
  const s = RAIL.services[service];
  if (!s || date < s[0] || date > s[1]) return false;
  const dow = (new Date(Date.UTC(+date.slice(0, 4), +date.slice(4, 6) - 1, +date.slice(6, 8))).getUTCDay() + 6) % 7;
  return s[2][dow] === '1';
}

// ---------------------------------------------------------------- upstream

type BoardRow = {
  Servertime: string;
  Querytime: string;
  Traincode: string;
  Traindate: string;
  Origin: string;
  Destination: string;
  Origintime: string;
  Status: string;
  Lastlocation: string;
  Duein: string;
  Late: string;
  Expdepart: string;
  Schdepart: string;
  Exparrival: string;
  Scharrival: string;
  Traintype: string;
  Locationtype: string;
};
export type Movement = {
  LocationCode: string;
  LocationOrder: string;
  LocationType: string;
  ScheduledArrival: string;
  ScheduledDeparture: string;
  ExpectedArrival: string;
  ExpectedDeparture: string;
  /** Actual times, and '1' when they were measured automatically rather than typed in. */
  Arrival?: string;
  Departure?: string;
  AutoArrival?: string;
};

type Cached<T> = { at: number; value: Promise<T> };
const boards = new Map<string, Cached<BoardRow[]>>();
const movements = new Map<string, Cached<Movement[]>>();

/** Shares requests and keeps results for `fresh` ms; failures aren't kept. */
function cached<T>(store: Map<string, Cached<T>>, key: string, fresh: number, load: () => Promise<T>) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < fresh) return hit.value;
  const value = load();
  store.set(key, { at: Date.now(), value });
  value.catch(() => store.get(key)?.value === value && store.delete(key));
  if (store.size > 500) for (const [k, v] of store) if (Date.now() - v.at > fresh) store.delete(k);
  return value;
}

async function get(path: string) {
  const res = await fetch(BASE + path, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
  if (!res.ok) throw new Error(`Irish Rail returned ${res.status}`);
  return parser.parse(await res.text());
}

function board(station: string) {
  return cached(boards, station, BOARD_FRESH, async () => {
    const xml = await get(`/getStationDataByCodeXML_WithNumMins?StationCode=${station}&NumMins=${WINDOW_MINS}`);
    return (xml?.ArrayOfObjStationData?.objStationData ?? []) as BoardRow[];
  });
}

/** The next 90 minutes at one station, from Irish Rail's live board, soonest first. */
export async function stationTrains(station: string): Promise<StationTrain[]> {
  const rows = await board(station);
  return rows
    .map((row) => {
      const late = Number(text(row.Late)) || 0;
      const status = text(row.Lastlocation);
      // A train that ends here has no departure time ("00:00"), so use its arrival.
      const terminates = text(row.Locationtype) === 'D';
      const code = text(row.Traincode);
      const date = boardDate(text(row.Traindate));
      return {
        code,
        gone: (!terminates && past(code, date, station, status)) || undefined,
        note: date ? diversion(code, date) : undefined,
        origin: text(row.Origin),
        destination: text(row.Destination),
        scheduled: text(terminates ? row.Scharrival : row.Schdepart).slice(0, 5),
        expected: text(terminates ? row.Exparrival : row.Expdepart).slice(0, 5),
        dueIn: Number(text(row.Duein)) || 0,
        late,
        terminates,
        dart: text(row.Traintype).toUpperCase() === 'DART',
        status: status || undefined,
      };
    })
    .filter((t) => t.code)
    .sort((a, b) => a.dueIn - b.dueIn);
}

export function trainMovements(code: string, date: string) {
  return cached(movements, `${code}|${date}`, MOVEMENTS_FRESH, async () => {
    const xml = await get(`/getTrainMovementsXML?TrainId=${encodeURIComponent(code)}&TrainDate=${encodeURIComponent(date)}`);
    return (xml?.ArrayOfObjTrainMovements?.objTrainMovements ?? []) as Movement[];
  });
}

/**
 * When a train really left the stop at `i`, in minutes, or null if it hasn't.
 * Irish Rail's board can go on listing a train that left early.
 */
export function leftAt(ordered: Movement[], i: number): number | null {
  const at = mins(text(ordered[i]?.Departure));
  // A later stop too, so one stray time at this station isn't taken as leaving.
  const seenAfter = ordered.slice(i + 1).some((m) => mins(text(m.Arrival)) !== null || mins(text(m.Departure)) !== null);
  return at !== null && seenAfter ? at : null;
}

const CODE_OF = new Map(STATIONS.map((s) => [s[1], s[0]]));
/** From "Departed Leixlip (Confey)" and the timetable: is the train past `station`? */
function past(code: string, date: string | null, station: string, status: string) {
  const [, verb, name] = /^(Arrived|Departed) (.+)$/.exec(status) ?? [];
  const at = name && CODE_OF.get(name);
  if (!at || !date) return false;
  return (RAIL.trains[code] ?? []).some(([service, p, start]) => {
    const { stops } = RAIL.patterns[p];
    const [here, seen] = [stops.indexOf(station), stops.indexOf(at)];
    return here >= 0 && (seen > here || (seen === here && verb === 'Departed')) && runsOn(service, date, start);
  });
}

// ---------------------------------------------------------------- timetable

type Leg = { pattern: Rail['patterns'][number]; i: number; j: number };

/**
 * Does this train call at `to` after `from`, by the timetable? "unknown" when
 * the timetable doesn't have it running today or has it not calling at
 * `from` (a special, or a changed working): those are checked live.
 */
function timetableLeg(code: string, date: string | null, originTime: number | null, from: string, to: string): Leg | 'no' | 'unknown' {
  const trips = RAIL.trains[code];
  if (!trips || !date) return 'unknown';
  const running = trips.filter((t) => runsOn(t[0], date));
  // One code can run twice a day; the origin time says which.
  const exact = running.filter((t) => originTime !== null && t[2] % 1440 === originTime);
  let sawFrom = false;
  for (const [, p] of exact.length ? exact : running) {
    const pattern = RAIL.patterns[p];
    const i = pattern.stops.indexOf(from);
    if (i < 0) continue;
    sawFrom = true;
    const j = pattern.stops.indexOf(to, i + 1);
    if (j > i) return { pattern, i, j };
  }
  return sawFrom ? 'no' : 'unknown';
}

/** Next trains from the timetable alone, for when none are due in the live window. */
function timetableNext(from: string, to: string, limit: number, skip: Set<string>): Journey[] {
  const { date, minutes: now } = irishNow();
  // Yesterday's services too: a train after midnight belongs to the day before.
  const days = [
    { date: shiftDate(date, -1), offset: -1440 },
    { date, offset: 0 },
    { date: shiftDate(date, 1), offset: 1440 },
  ];
  const found: Journey[] = [];
  for (const d of days) {
    for (const [code, trips] of Object.entries(RAIL.trains)) {
      for (const [service, p, start] of trips) {
        const pattern = RAIL.patterns[p];
        const i = pattern.stops.indexOf(from);
        if (i < 0) continue;
        const j = pattern.stops.indexOf(to, i + 1);
        if (j < 0 || skip.has(code) || !runsOn(service, d.date, start)) continue;
        const dep = start + pattern.at[i] + d.offset;
        if (dep < now + WINDOW_MINS - 15) continue;
        const arr = start + pattern.at[j] + d.offset;
        found.push({
          code,
          // DART train codes start with E.
          dart: /^E/.test(code),
          origin: pattern.stops[0],
          destination: pattern.stops[pattern.stops.length - 1],
          depart: clock(dep),
          departIn: dep - now,
          arrive: clock(arr),
          arriveIn: arr - now,
          duration: arr - dep,
          stopsBetween: j - i - 1,
          source: 'timetable',
          note: diversion(code, d.date),
          day: dep >= 1440 ? 'tomorrow' : 'today',
        });
      }
    }
  }
  const byName = new Map(STATIONS.map((s) => [s[0], s[1]]));
  return found
    .sort((a, b) => a.departIn - b.departIn)
    .filter((j, k, all) => k === 0 || j.code !== all[k - 1].code || j.depart !== all[k - 1].depart)
    .slice(0, limit)
    .map((j) => ({ ...j, origin: byName.get(j.origin) ?? j.origin, destination: byName.get(j.destination) ?? j.destination }));
}

// ---------------------------------------------------------------- plan

export class PlanError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function plan(from: string, to: string): Promise<Plan> {
  if (!STATION_CODES.has(from) || !STATION_CODES.has(to)) throw new PlanError('Unknown station.', 400);
  if (from === to) throw new PlanError('Pick two different stations.', 400);

  const rows = await board(from);
  const now = mins(rows[0]?.Querytime ?? '') ?? irishNow().minutes;
  const updated = rows[0]?.Servertime ?? new Date().toISOString();

  type Candidate = { row: BoardRow; code: string; dep: number; leg: Leg | null };
  const possible: Candidate[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const code = text(row.Traincode);
    // O: starts here, S: stops here. D (ends here) and T (passes) can't be boarded.
    if (!code || seen.has(code) || !['O', 'S'].includes(text(row.Locationtype))) continue;
    seen.add(code);
    const dep = mins(text(row.Expdepart)) ?? mins(text(row.Schdepart));
    if (dep === null) continue;
    const leg = timetableLeg(code, boardDate(text(row.Traindate)), mins(text(row.Origintime)), from, to);
    if (leg === 'no') continue;
    possible.push({ row, code, dep: after(dep, now), leg: leg === 'unknown' ? null : leg });
  }
  possible.sort((a, b) => a.dep - b.dep);

  // Live movements for the first few, and for every train the timetable can't vouch for.
  const checks = possible.filter((c, k) => k < LIVE_LOOKUPS || !c.leg);
  const live = await Promise.all(checks.map((c) => trainMovements(c.code, text(c.row.Traindate)).catch(() => null)));
  const liveByCode = new Map(checks.map((c, k) => [c.code, live[k]]));

  const journeys: Journey[] = [];
  for (const c of possible) {
    const { row, code, dep } = c;
    const late = Number(text(row.Late));
    const status = text(row.Status);
    const notStarted = status === 'No Information' || status === 'Not yet departed';
    const sched = mins(text(row.Schdepart));
    const base = {
      code,
      dart: text(row.Traintype).toUpperCase() === 'DART',
      origin: text(row.Origin),
      destination: text(row.Destination),
      depart: clock(dep),
      scheduled: sched !== null && clock(sched) !== clock(dep) ? clock(sched) : undefined,
      departIn: Math.max(0, dep - now),
      late: Number.isFinite(late) ? late : undefined,
      notStarted: notStarted || undefined,
      lastLocation: text(row.Lastlocation) || undefined,
      note: diversion(code, boardDate(text(row.Traindate)) ?? ''),
    };

    const moves = liveByCode.get(code);
    if (moves?.length) {
      // Live movements: the train's actual calling pattern and expected times.
      const ordered = [...moves].sort((a, b) => Number(a.LocationOrder) - Number(b.LocationOrder));
      const i = ordered.findIndex((m) => text(m.LocationCode) === from && ['O', 'S'].includes(text(m.LocationType)));
      const j = ordered.findIndex((m, k) => k > i && text(m.LocationCode) === to && ['S', 'D'].includes(text(m.LocationType)));
      if (i < 0 || j < 0) continue;
      const m = ordered[j];
      const expected = mins(text(m.ExpectedArrival)) ?? mins(text(m.ScheduledArrival));
      if (expected === null) continue;
      const went = leftAt(ordered, i);
      const left = went === null ? null : after(went, dep);
      const arr = after(expected, left ?? dep);
      const stopsBetween = ordered.slice(i + 1, j).filter((x) => text(x.LocationType) === 'S').length;
      journeys.push({ ...base, arrive: clock(arr), arriveIn: arr - now, duration: arr - (left ?? dep), stopsBetween, source: 'live', left: left === null ? undefined : clock(left) });
    } else if (c.leg) {
      // Timetable gap between the two stations, from the live departure.
      const gap = c.leg.pattern.at[c.leg.j] - c.leg.pattern.at[c.leg.i];
      const arr = dep + gap;
      journeys.push({
        ...base,
        arrive: clock(arr),
        arriveIn: arr - now,
        duration: gap,
        stopsBetween: c.leg.j - c.leg.i - 1,
        source: 'estimate',
      });
    }
  }

  journeys.sort((a, b) => a.arriveIn - b.arriveIn || a.departIn - b.departIn);
  const catchable = journeys.filter((j) => !j.left);
  const later = catchable.length < 2 ? timetableNext(from, to, 3 - catchable.length, new Set(journeys.map((j) => j.code))) : [];

  // Changes: shown when there's no direct train soon, or one gets there first.
  const firstDirect = Math.min(...catchable.map((j) => j.arriveIn), ...later.map((j) => j.arriveIn));
  const changes = (await connections(from, to).catch((err) => (console.error(err), []))).filter(
    (c) => !catchable.length || c.arriveIn < firstDirect - 5,
  );
  return { from, to, updated, journeys, later, connections: changes, missed: missed(from, to, WINDOW_MINS) };
}
