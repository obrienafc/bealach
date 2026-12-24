import 'server-only';
import { XMLParser } from 'fast-xml-parser';
import { diversion } from './diversions';
import type { TrainDetail, TrainStop } from './journeys';
import { irishNow, shiftDate } from './plan';

// One train's calling pattern: every stop in order, what has happened so far,
// and an estimate for the rest. The estimate starts from how late the train is
// now and adds how its lateness usually changes between here and each later
// stop, from the recorder's history (recorder/, /typical). With no history it
// falls back to Irish Rail's own expected times.

const BASE = 'https://api.irishrail.ie/realtime/realtime.asmx';
export const RECORDER = process.env.BEALACH_RECORDER_URL ?? 'https://bealach-recorder.personal-c68.workers.dev';
/** Fewer recorded runs than this and the history is shown but not used in estimates. */
const MIN_RUNS = 3;
const MOVEMENTS_FRESH = 30_000;
const TYPICAL_FRESH = 15 * 60_000;

type Movement = Record<string, string>;
type Typical = {
  runs: number;
  onTime: number;
  short: number;
  since: string | null;
  stops: Record<string, { late: number; runs: number }>;
};

const parser = new XMLParser({ parseTagValue: false, isArray: (name) => name === 'objTrainMovements' });
const text = (v: unknown) => String(v ?? '').trim();

type Cached<T> = { at: number; value: Promise<T> };
const cache = new Map<string, Cached<unknown>>();
function cached<T>(key: string, fresh: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key) as Cached<T> | undefined;
  if (hit && Date.now() - hit.at < fresh) return hit.value;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return value;
}

/** "HH:MM:SS" to seconds after midnight; null for blanks and the "00:00:00" placeholder. */
function secs(hms: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(hms);
  if (!m || hms.startsWith('00:00:00')) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}
const clock = (s: number) => {
  const m = Math.round(s / 60);
  const d = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(d / 60)).padStart(2, '0')}:${String(d % 60).padStart(2, '0')}`;
};

/** Irish Rail's date format, "19 Dec 2026", for today or a day either side in Dublin. */
function railDate(offsetDays = 0) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date(Date.now() + offsetDays * 86_400_000))
    .replace('Sept', 'Sep');
}

function movements(code: string, date: string) {
  return cached(`m|${code}|${date}`, MOVEMENTS_FRESH, async () => {
    const url = `${BASE}/getTrainMovementsXML?TrainId=${encodeURIComponent(code)}&TrainDate=${encodeURIComponent(date)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
    if (!res.ok) throw new Error(`Irish Rail returned ${res.status}`);
    const xml = parser.parse(await res.text());
    return (xml?.ArrayOfObjTrainMovements?.objTrainMovements ?? []) as Movement[];
  });
}

/** History is a nice-to-have: if the recorder is slow or down, carry on without it. */
function typical(code: string): Promise<Typical | null> {
  return cached(`t|${code}`, TYPICAL_FRESH, async () => {
    const res = await fetch(`${RECORDER}/typical?code=${encodeURIComponent(code)}`, {
      signal: AbortSignal.timeout(2_500),
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`Recorder returned ${res.status}`);
    return (await res.json()) as Typical;
  }).catch(() => null);
}

export class TrainError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function trainDetail(code: string): Promise<TrainDetail> {
  if (!/^[A-Z0-9]{1,8}$/.test(code)) throw new TrainError('That isn’t a train code.', 400);
  const history = typical(code);
  // A train that left before midnight is still listed under yesterday.
  let rows = await movements(code, railDate());
  let date = irishNow().date;
  if (!rows.length) {
    rows = await movements(code, railDate(-1));
    date = shiftDate(date, -1);
  }
  if (!rows.length) throw new TrainError(`Irish Rail has no movements for ${code} today.`, 404);
  const hist = await history;

  rows = rows
    // "Killarney Check" and the like are where trains reverse, not stops.
    .filter((r) => ['O', 'S', 'D'].includes(text(r.LocationType)) && !/ Check$/.test(text(r.LocationFullName)))
    .sort((a, b) => Number(a.LocationOrder) - Number(b.LocationOrder));
  const start = secs(text(rows[0]?.ScheduledDeparture)) ?? 0;
  // Times after midnight belong to the same run: 00:20 after a 23:30 start is 24:20.
  const day = (t: number | null) => (t === null ? null : t < start - 6 * 3600 ? t + 86_400 : t);

  const raw = rows.map((r) => {
    const type = text(r.LocationType);
    const schedArr = type === 'O' ? null : day(secs(text(r.ScheduledArrival)));
    const schedDep = type === 'D' ? null : day(secs(text(r.ScheduledDeparture)));
    const actArr = type === 'O' ? null : day(secs(text(r.Arrival)));
    const actDep = type === 'D' ? null : day(secs(text(r.Departure)));
    const expArr = type === 'O' ? null : day(secs(text(r.ExpectedArrival)));
    return {
      code: text(r.LocationCode),
      name: text(r.LocationFullName),
      type,
      sched: (schedArr ?? schedDep)!,
      actual: actArr ?? actDep,
      expected: expArr ?? day(secs(text(r.ExpectedDeparture))),
      here: text(r.StopType) === 'C',
    };
  });

  // How late it is now: at the last stop it has reached.
  let last = -1;
  raw.forEach((s, i) => {
    if (s.actual !== null) last = i;
  });
  const liveLate = last >= 0 ? raw[last].actual! - raw[last].sched : null;
  const usable = hist && hist.runs >= MIN_RUNS ? hist.stops : null;
  const usual = (station: string) => usable?.[station]?.late ?? null;

  const stops: TrainStop[] = raw.map((s, i) => {
    const passed = i <= last;
    let estimate: number | null = null;
    let basis: TrainStop['basis'] = null;
    if (!passed) {
      const here = usual(s.code);
      const from = last >= 0 ? usual(raw[last].code) : null;
      if (liveLate !== null && here !== null && from !== null) {
        estimate = s.sched + liveLate + (here - from);
        basis = 'history';
      } else if (liveLate === null && here !== null) {
        estimate = s.sched + here;
        basis = 'history';
      } else if (liveLate !== null) {
        estimate = s.expected ?? s.sched + liveLate;
        basis = 'live';
      } else if (s.expected !== null) {
        estimate = s.expected;
        basis = 'live';
      }
      // Trains rarely run more than a minute early.
      if (estimate !== null) estimate = Math.max(estimate, s.sched - 60);
    }
    const h = hist?.stops[s.code];
    return {
      code: s.code,
      name: s.name,
      sched: clock(s.sched),
      actual: passed && s.actual !== null ? clock(s.actual) : null,
      late: passed && s.actual !== null ? Math.round((s.actual - s.sched) / 60) : null,
      estimate: estimate === null ? null : clock(estimate),
      estimateLate: estimate === null ? null : Math.round((estimate - s.sched) / 60),
      basis,
      usually: h ? Math.round(h.late / 60) : null,
      usuallyRuns: h?.runs ?? 0,
      passed,
      here: s.here,
    };
  });

  return {
    code,
    from: raw[0]?.name ?? '',
    to: raw[raw.length - 1]?.name ?? '',
    stops,
    history: hist ? { runs: hist.runs, onTime: hist.onTime, short: hist.short, since: hist.since } : null,
    note: diversion(code, date),
    updated: new Date().toISOString(),
  };
}
