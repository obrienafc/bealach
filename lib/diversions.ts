import 'server-only';
import works from '@/data/diversions.json';
import type { MissedTrain } from './journeys';
import { clock, irishNow, RAIL, runsOn, STATIONS } from './plan';

// Peak trains sent round Drumcondra while a bridge there is repaired. Which
// ones is typed in from the operator's notice; which days comes from the
// timetable, so the marks stop by themselves once it has them calling there.

const TRAINS = new Set(works.trains);
const TERMINUS = 'DCKLS';

/** The stops of a diverted train on `date`, or null when it runs as normal or not at all. */
function divertedStops(code: string, date: string) {
  if (!TRAINS.has(code)) return null;
  const run = RAIL.trains[code]?.find(([service, , start]) => runsOn(service, date, start));
  if (!run) return null;
  const { stops } = RAIL.patterns[run[1]];
  return stops.includes(works.misses) ? null : { stops, start: run[2] };
}

/** "Diverted, not stopping at Drumcondra", for a train on a day (YYYYMMDD) it is. */
export function diversion(code: string, date: string): string | undefined {
  const d = divertedStops(code, date);
  if (!d) return undefined;
  if (d.stops[d.stops.length - 1] === TERMINUS) return 'Diverted to Docklands, not stopping at Drumcondra or Connolly';
  if (d.stops[0] === TERMINUS) return 'Starts from Docklands, not stopping at Connolly or Drumcondra';
  return 'Diverted, not stopping at Drumcondra';
}

/** Trains that would normally go from `from` to `to` in the next `within` minutes, but are diverted today. */
export function missed(from: string, to: string, within: number, at = irishNow()): MissedTrain[] {
  const out: MissedTrain[] = [];
  for (const code of TRAINS) {
    const today = divertedStops(code, at.date);
    if (!today) continue;
    const goes = (stops: string[]) => stops.includes(from) && stops.indexOf(to) > stops.indexOf(from);
    if (goes(today.stops)) continue;
    const usual = RAIL.trains[code].find(
      ([, p, start]) => Math.abs(start - today.start) <= 3 && RAIL.patterns[p].stops.includes(works.misses) && goes(RAIL.patterns[p].stops),
    );
    if (!usual) continue;
    const { stops, at: times } = RAIL.patterns[usual[1]];
    const dep = usual[2] + times[stops.indexOf(from)];
    if (dep < at.minutes || dep > at.minutes + within) continue;
    const end = stops[stops.length - 1];
    out.push({
      code,
      depart: clock(dep),
      departIn: dep - at.minutes,
      destination: STATIONS.find((s) => s[0] === end)?.[1] ?? end,
      note: diversion(code, at.date)!,
    });
  }
  return out.sort((a, b) => a.departIn - b.departIn);
}
