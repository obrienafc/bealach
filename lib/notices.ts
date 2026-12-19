import 'server-only';
import { fetchTrains } from './trains';
import { irishNow, RAIL, runsOn, shiftDate, STATIONS } from './plan';
import type { Notice, Notices } from './journeys';

// Service notices worked out from the live trains feed, so they need no
// third-party source: most of Irish Rail's own delay posts ("The 18:48
// Howth/Greystones service has departed Seapoint and is operating +26 minutes
// behind schedule") say what this feed already shows. Each late train carries
// the stations it has still to call at and when, from the timetable, so the
// planner can show the ones that affect your trip.

/** A train this late or later gets a notice. */
export const LATE_MINS = 10;
/** Enough late DARTs at once to say "DART delays" rather than list them. */
const DART_LINE_COUNT = 3;
const FRESH = 30_000;

const NAMES = new Map(STATIONS.map((s) => [s[0], s[1]]));

/** The timetable stops still ahead of a train, with minutes after midnight (scheduled). */
function stopsAhead(code: string, next: string | undefined, nowMins: number) {
  const { date } = irishNow();
  const runs = RAIL.trains[code] ?? [];
  // Today's run, or yesterday's for a train still out after midnight.
  for (const [day, offset] of [
    [date, 0],
    [shiftDate(date, -1), -1440],
  ] as const) {
    const run = runs.find(([service]) => runsOn(service, day));
    if (!run) continue;
    const [, p, start] = run;
    const pattern = RAIL.patterns[p];
    const times = pattern.at.map((t) => start + t + offset);
    // From the next stop if the feed names it; else whatever isn't long past.
    let from = next ? pattern.stops.findIndex((s) => NAMES.get(s) === next) : -1;
    if (from < 0) from = times.findIndex((t) => t >= nowMins - 5);
    if (from < 0) continue;
    return pattern.stops.slice(from).map((station, i) => [station, times[from + i]] as [string, number]);
  }
  return [];
}

let cache: { at: number; value: Promise<Notices> } | null = null;

export function notices(): Promise<Notices> {
  if (cache && Date.now() - cache.at < FRESH) return cache.value;
  const value = build();
  cache = { at: Date.now(), value };
  value.catch(() => (cache = null));
  return value;
}

async function build(): Promise<Notices> {
  const trains = await fetchTrains();
  const { minutes } = irishNow();
  const late: Notice[] = trains
    .filter((t) => (t.delay ?? 0) >= LATE_MINS)
    .sort((a, b) => (b.delay ?? 0) - (a.delay ?? 0))
    .map((t) => ({
      kind: 'late' as const,
      code: t.label,
      mode: t.mode,
      title: t.departed ? `${t.departed} ${t.title}` : t.title,
      late: t.delay!,
      at: t.status ?? null,
      ahead: Object.fromEntries(stopsAhead(t.label, t.next, minutes)),
    }));

  const darts = trains.filter((t) => t.mode === 'dart');
  const lateDarts = darts.filter((t) => (t.delay ?? 0) >= LATE_MINS);
  const lines: Notice[] =
    lateDarts.length >= DART_LINE_COUNT
      ? [
          {
            kind: 'line',
            mode: 'dart',
            title: 'DART delays',
            text: `${lateDarts.length} of ${darts.length} DARTs are running ${LATE_MINS}+ minutes late, up to ${Math.max(...lateDarts.map((t) => t.delay ?? 0))}.`,
          },
        ]
      : [];

  return { notices: [...lines, ...late], running: trains.length, updated: new Date().toISOString() };
}
