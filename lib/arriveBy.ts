import 'server-only';
import { diversion } from './diversions';
import type { ArriveBy, ArriveOption } from './journeys';
import { clock, irishNow, plan, PlanError, RAIL, runsOn, shiftDate, STATIONS } from './plan';
import { recorder } from './recorder';

// "Which train do I need, to be there by nine?" The timetable says which
// trains are due in time; the recorder says how late each usually is at that
// station. The best is the last one to leave that can be relied on.

/** Look at trains due up to this long before the time given. */
const BEFORE_MINS = 180;
const HISTORY_DAYS = 13;
/** Good enough to recommend. */
const RELIABLE = 0.85;
/** With fewer runs than this, show similar trains' record instead. */
const MIN_RUNS = 3;
/** How many runs' worth of say similar trains get in a train's chances. */
const PRIOR = 5;
const EARLIER = 2;
const RISKIER = 3;

type Row = { date: string; code: string; dep: number; arr: number; actArr: number | null };
type Past = { code: string; arr: number; late: number };

const NAMES = new Map(STATIONS.map((s) => [s[0], s[1]]));
const ORIGINS = new Map(Object.entries(RAIL.trains).map(([code, runs]) => [code, RAIL.patterns[runs[0][1]].stops[0]]));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

async function history(from: string, to: string, today: string): Promise<Past[]> {
  const iso = (d: string) => d.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const q = new URLSearchParams({ from, to, start: iso(shiftDate(today, -HISTORY_DAYS)), end: iso(today) });
  const { runs } = await recorder<{ runs: Row[] }>(`/runs?${q}`, 900);
  return runs.flatMap((r) => (r.actArr === null ? [] : [{ code: r.code, arr: r.arr, late: r.actArr - r.arr }]));
}

/** `date` is YYYYMMDD and `by` minutes after midnight, both Irish time. */
export async function arriveBy(from: string, to: string, date: string, by: number): Promise<ArriveBy> {
  if (!NAMES.has(from) || !NAMES.has(to)) throw new PlanError('Unknown station.', 400);
  if (from === to) throw new PlanError('Pick two different stations.', 400);
  const now = irishNow();
  if (date < now.date || date > shiftDate(now.date, 7)) throw new PlanError('Pick a day in the next week.', 400);
  const today = date === now.date;

  // Every direct train that day, with the day before's still running after midnight.
  type Train = { code: string; origin: string; destination: string; dep: number; arr: number; stops: number };
  const trains = new Map<string, Train>();
  for (const [day, offset] of [
    [date, 0],
    [shiftDate(date, -1), -1440],
  ] as const) {
    for (const [code, runs] of Object.entries(RAIL.trains)) {
      for (const [service, p, start] of runs) {
        const { stops, at } = RAIL.patterns[p];
        const i = stops.indexOf(from);
        const j = i < 0 ? -1 : stops.indexOf(to, i + 1);
        if (j < 0 || !runsOn(service, day, start)) continue;
        const dep = start + at[i] + offset;
        if (dep < 0) continue;
        trains.set(`${code}|${dep}`, { code, origin: stops[0], destination: stops[stops.length - 1], dep, arr: start + at[j] + offset, stops: j - i - 1 });
      }
    }
  }

  const [past, live] = await Promise.all([
    history(from, to, now.date).catch(() => []),
    // Trains on their way now: their delay today beats their usual one.
    today && by - now.minutes < 240 ? plan(from, to).catch(() => null) : null,
  ]);
  const running = new Map((live?.journeys ?? []).filter((j) => j.source !== 'timetable' && !j.notStarted).map((j) => [j.code, j]));

  const options: (ArriveOption & { chance: number; order: number })[] = [];
  for (const t of trains.values()) {
    const onNow = today ? running.get(t.code) : undefined;
    if (t.arr > by || t.arr < by - BEFORE_MINS) continue;
    if (today && t.dep < now.minutes && !onNow) continue;

    const margin = (by - t.arr) * 60;
    const inTime = (xs: Past[]) => xs.filter((x) => x.late <= margin).length;
    // The same train: same code, due at the same time give or take a retiming.
    const own = past.filter((x) => x.code === t.code && Math.abs((x.arr % 86_400) / 60 - (t.arr % 1440)) <= 3);
    const sameOrigin = past.filter((x) => ORIGINS.get(x.code) === t.origin);
    const similar = sameOrigin.length >= MIN_RUNS ? sameOrigin : past;
    const shown = own.length >= MIN_RUNS ? own : similar;

    let late = shown.length ? Math.round(median(shown.map((x) => x.late)) / 60) : null;
    // A handful of runs proves little either way, so lean on similar trains too.
    const prior = similar.length ? inTime(similar) / similar.length : 0.5;
    let chance = (inTime(own) + PRIOR * prior) / (own.length + PRIOR);
    if (onNow) {
      late = Math.round(onNow.arriveIn + now.minutes - t.arr);
      // Two minutes to spare, or it's a gamble.
      chance = onNow.left ? 0 : t.arr + late <= by - 2 ? 0.95 : t.arr + late <= by ? 0.5 : 0;
    }
    options.push({
      code: t.code,
      dart: /^E/.test(t.code),
      destination: NAMES.get(t.destination) ?? t.destination,
      origin: NAMES.get(t.origin) ?? t.origin,
      depart: clock(t.dep),
      due: clock(t.arr),
      expected: clock(t.arr + (late ?? 0)),
      late,
      stopsBetween: t.stops,
      basis: onNow ? 'live' : !shown.length ? 'timetable' : own.length >= MIN_RUNS ? 'train' : 'similar',
      runs: shown.length,
      inTime: inTime(shown),
      chance,
      reliable: chance >= RELIABLE,
      left: onNow?.left,
      note: diversion(t.code, date),
      order: t.dep,
    });
  }
  options.sort((a, b) => a.order - b.order);

  let best = options.findLastIndex((o) => o.reliable);
  if (best < 0) best = options.reduce((b, o, k) => (!o.left && (b < 0 || o.chance > options[b].chance) ? k : b), -1);
  return {
    from,
    to,
    direct: trains.size > 0,
    best: best < 0 ? null : options[best].code,
    options: options.slice(Math.max(0, best - EARLIER), best + 1 + RISKIER).map(({ chance: _, order: __, ...o }) => o),
  };
}
