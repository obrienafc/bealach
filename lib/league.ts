import 'server-only';
import { routeInfo, routeKey } from './buses';
import type { BusRank, League, TrainRank } from './insights';
import { irishNow } from './plan';
import { recorder } from './recorder';
import { index, runsOn, sampler } from './stops';
import { previousDay, serviceDayStart } from './time';

// The public league table: which bus routes' timetabled buses didn't show up
// on live tracking, and which trains arrive late. Buses are worked out here
// because the app has the timetable; trains come ready-made from the recorder.

const DAYS = 7;
/** A route needs this many timetabled buses to be ranked. */
const MIN_BUSES = 50;
/** The recorder reads the feed 480 times a day; fewer than this and the day is skipped. */
const MIN_DAY_SAMPLES = 100;

type BusDay = { date: string; routes: Record<string, [number[], number[]]>; samples: number[] };

async function buses(): Promise<League['buses']> {
  const ix = await index();
  if (!ix) return null;
  // Whole service days only. They run past midnight, so yesterday's isn't
  // over until the early morning.
  const now = irishNow();
  let date = previousDay(now.date);
  if (now.minutes < 6 * 60) date = previousDay(date);
  const dates: string[] = [];
  for (let i = 0; i < DAYS; i++, date = previousDay(date)) dates.push(date);

  const days = (await Promise.all(dates.map((d) => recorder<BusDay>(`/bus-day?date=${d}`, 86_400).catch(() => null)))).filter(
    (d): d is BusDay => d !== null && d.samples.length >= MIN_DAY_SAMPLES,
  );
  if (!days.length) return null;

  const ranks = new Map<string, BusRank>();
  for (const day of days) {
    const midnight = serviceDayStart(day.date) / 1000;
    const sampled = sampler(day.samples);
    const seen = new Map(Object.entries(day.routes).map(([r, dirs]) => [r, dirs.map((s) => new Set(s))]));
    for (const [p, r, dir, , service, gaps] of ix.t.trips) {
      if (!runsOn(ix.t.services[service], day.date)) continue;
      const id = ix.t.routes[r];
      // No bus all day on a route means it isn't tracked, or its ID changed
      // in a new timetable. Neither says anything about its buses.
      const there = seen.get(routeKey(id));
      const info = routeInfo(id);
      if (!there || !info) continue;
      const key = `${info.operator}|${info.name}`;
      const rank = ranks.get(key) ?? { route: info.name, name: info.long, operator: info.operator, expected: 0, tracked: 0 };
      const duration = ix.offsets[p][ix.offsets[p].length - 1] + 60;
      let start = 0;
      for (const gap of gaps) {
        start += gap;
        if (!sampled(midnight + start, midnight + start + duration)) continue;
        rank.expected++;
        if (there[dir ? 1 : 0].has(start)) rank.tracked++;
      }
      ranks.set(key, rank);
    }
  }
  const all = [...ranks.values()];
  const sum = (f: (r: BusRank) => number) => all.reduce((n, r) => n + f(r), 0);
  return {
    from: days[days.length - 1].date,
    to: days[0].date,
    expected: sum((r) => r.expected),
    tracked: sum((r) => r.tracked),
    routes: all.filter((r) => r.expected >= MIN_BUSES).sort((a, b) => a.tracked / a.expected - b.tracked / b.expected),
  };
}

type Row = { code?: string; origin: string; destination: string; depart?: number; runs: number; on_time: number; average: number; worst: number };
type Punctuality = { since: string; runs: number; on_time: number; trains: Row[]; routes: Row[] };

const clock = (s: number) => `${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
const toRank = (r: Row): TrainRank => ({
  code: r.code,
  origin: r.origin,
  destination: r.destination,
  depart: r.depart === undefined ? undefined : clock(r.depart),
  runs: r.runs,
  onTime: r.on_time,
  average: Math.round(r.average / 60),
  worst: Math.round(r.worst / 60),
});

async function trains(): Promise<League['trains']> {
  const p = await recorder<Punctuality>('/punctuality', 3600);
  // DART and Commuter trains between the same two stations are one route here.
  const routes = new Map<string, Row>();
  for (const r of p.routes) {
    const key = `${r.origin}|${r.destination}`;
    const had = routes.get(key);
    routes.set(
      key,
      had
        ? {
            ...had,
            runs: had.runs + r.runs,
            on_time: had.on_time + r.on_time,
            average: (had.average * had.runs + r.average * r.runs) / (had.runs + r.runs),
            worst: Math.max(had.worst, r.worst),
          }
        : r,
    );
  }
  return {
    since: p.since,
    runs: p.runs,
    onTime: p.on_time,
    routes: [...routes.values()].sort((a, b) => a.on_time / a.runs - b.on_time / b.runs).map(toRank),
    services: p.trains.map(toRank),
  };
}

export async function league(): Promise<League> {
  const fail = (what: string) => (err: Error) => (console.warn(`League ${what}: ${err.message}`), null);
  const [b, t] = await Promise.all([buses().catch(fail('buses')), trains().catch(fail('trains'))]);
  if (!b && !t) throw new Error('No league data');
  return { buses: b, trains: t };
}
