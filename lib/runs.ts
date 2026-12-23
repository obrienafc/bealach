import 'server-only';
import { ON_TIME, type CommuteSummary, type Run } from './insights';
import { irishNow, PlanError, STATIONS, text, trainMovements } from './plan';
import { recorder } from './recorder';

// Recorded trains between two stations, for the refund helper and the commute report.

type Row = { date: string; code: string; dep: number; actDep: number | null; arr: number; actArr: number | null };
const CODES = new Set(STATIONS.map((s) => s[0]));

const clock = (s: number) => `${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
/** Whole minutes late, rounded down so a claim never overstates it. */
const lateBy = (actual: number, sched: number) => Math.floor((actual - sched) / 60);
const toRun = (r: Row): Run => ({
  date: r.date,
  code: r.code,
  depart: clock(r.dep),
  left: r.actDep === null ? null : clock(r.actDep),
  arrive: clock(r.arr),
  arrived: r.actArr === null ? null : clock(r.actArr),
  late: r.actArr === null ? null : lateBy(r.actArr, r.arr),
});
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1] ?? 0;

const isoToday = () => irishNow().date.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function check(from: string, to: string) {
  if (!CODES.has(from) || !CODES.has(to)) throw new PlanError('Unknown station.', 400);
  if (from === to) throw new PlanError('Pick two different stations.', 400);
}

async function rows(from: string, to: string, start: string, end: string) {
  const q = new URLSearchParams({ from, to, start, end });
  return (await recorder<{ runs: Row[] }>(`/runs?${q}`, 900)).runs;
}

/** Every recorded train between two stations on one day. */
export async function dayRuns(from: string, to: string, date: string): Promise<Run[]> {
  check(from, to);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new PlanError('That isn’t a date.', 400);
  return (await rows(from, to, date, date)).map(toRun);
}

const secs = (hms: string) => {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(hms);
  return !m || hms === '00:00:00' ? null : +m[1] * 3600 + +m[2] * 60 + +m[3];
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * One train on one day, straight from Irish Rail's records rather than
 * Bealach's, for the evidence in a refund claim and for arrivals the recorder missed.
 */
export async function oneRun(code: string, date: string, from: string, to: string): Promise<Run> {
  check(from, to);
  if (!/^[A-Z0-9]{1,8}$/.test(code) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PlanError('That isn’t a train.', 400);
  const [y, m, d] = date.split('-').map(Number);
  const moves = [...(await trainMovements(code, `${d} ${MONTHS[m - 1]} ${y}`))].sort((a, b) => Number(a.LocationOrder) - Number(b.LocationOrder));
  const i = moves.findIndex((x) => text(x.LocationCode) === from && ['O', 'S'].includes(text(x.LocationType)));
  const j = moves.findIndex((x, k) => k > i && text(x.LocationCode) === to && ['S', 'D'].includes(text(x.LocationType)));
  const dep = i < 0 ? null : secs(text(moves[i].ScheduledDeparture));
  let arr = j < 0 ? null : secs(text(moves[j].ScheduledArrival));
  if (dep === null || arr === null) throw new PlanError('Irish Rail has no record of that train.', 404);
  const day = (t: number | null) => (t !== null && t < dep - 6 * 3600 ? t + 86_400 : t);
  arr = day(arr)!;
  let actArr = day(secs(text(moves[j].Arrival)));
  // Filled in from the timetable, not measured: see parseMovements in recorder/.
  const before = moves.slice(0, j).reverse().find((x) => ['O', 'S'].includes(text(x.LocationType)));
  if (actArr !== null && actArr % 60 === 0 && text(moves[j].AutoArrival) !== '1' && !text(before?.Arrival) && !text(before?.Departure)) actArr = null;
  return toRun({ date, code, dep, actDep: day(secs(text(moves[i].Departure))), arr, actArr });
}

/** How the trains between two stations did at commuting time on the last seven days' weekdays. */
export async function commuteSummary(from: string, to: string, when: 'morning' | 'evening'): Promise<CommuteSummary> {
  check(from, to);
  const [start, end] = when === 'morning' ? [6 * 3600, 10 * 3600] : [15.5 * 3600, 19.5 * 3600];
  const today = isoToday();
  const weekday = (iso: string) => ![0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());
  const found = (await rows(from, to, shift(today, -7), shift(today, -1))).filter((r) => r.dep >= start && r.dep < end && weekday(r.date));
  const known = found.map(toRun).filter((r): r is Run & { late: number } => r.late !== null);

  const byTrain = new Map<string, number[]>();
  for (const r of known) byTrain.set(r.depart, [...(byTrain.get(r.depart) ?? []), r.late]);
  const onTime = (xs: number[]) => xs.filter((x) => x <= ON_TIME).length;
  return {
    from,
    to,
    window: `${clock(start)}–${clock(end)}`,
    runs: known.length,
    missing: found.length - known.length,
    onTime: onTime(known.map((r) => r.late)),
    usual: median(known.map((r) => r.late)),
    worst: known.length ? known.reduce((a, b) => (b.late > a.late ? b : a)) : null,
    days: new Set(known.map((r) => r.date)).size,
    trains: [...byTrain]
      .map(([depart, xs]) => ({ depart, runs: xs.length, onTime: onTime(xs), usual: median(xs) }))
      .sort((a, b) => a.depart.localeCompare(b.depart)),
  };
}
