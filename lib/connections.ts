import 'server-only';
import type { Itinerary, ItineraryLeg } from './journeys';
import { after, clock, irishNow, leftAt, mins, RAIL, runsOn, shiftDate, STATIONS, text, trainMovements } from './plan';
import { recorder } from './recorder';

// Journeys with a change: Connolly to Tullamore is a train or Luas to Heuston
// and an intercity from there. This searches the timetable with the
// connection scan algorithm (Dibbelt et al., 2013): every hop between two
// consecutive stops of every train running today, in departure order, keeping
// the earliest time each station can be reached. Then live movements are laid
// over the first legs, so delays and tight connections show.

/** Minutes to allow for changing trains at the same station. */
const CHANGE_MINS = 5;
/** Links between stations that aren't rail: [from, to, minutes, how]. Both ways. */
const LINKS: [string, string, number, string][] = [
  // Luas Red Line, Connolly to Heuston: about 15 minutes, every 5–10, plus walking.
  ['CNLLY', 'HSTON', 25, 'Luas Red Line'],
];
const OPTIONS = 3;
/** Longer waits between legs (overnight, say) aren't offered. */
const MAX_WAIT = 180;
/** Legs starting within this many minutes get live times. */
const LIVE_HORIZON = 150;

type Trip = { code: string; date: string; stops: string[]; times: number[] };
type Conn = { dep: number; arr: number; from: string; to: string; trip: number; i: number };

// Built on first use: plan.ts imports this module, so its exports aren't ready at load time.
let names: Map<string, string> | null = null;
const byName = { get: (code: string) => (names ??= new Map(STATIONS.map((s) => [s[0], s[1]]))).get(code) };
const links = new Map<string, { to: string; mins: number; via: string }[]>();
for (const [a, b, m, via] of LINKS) {
  for (const [x, y] of [
    [a, b],
    [b, a],
  ]) {
    (links.get(x) ?? links.set(x, []).get(x)!).push({ to: y, mins: m, via });
  }
}

// Connections for yesterday (trains still running after midnight), today and
// tomorrow, in minutes from today's midnight. Rebuilt once a day.
let day: { date: string; trips: Trip[]; conns: Conn[]; byArrival: Conn[] } | null = null;
function timetable(today: string) {
  if (day?.date === today) return day;
  const trips: Trip[] = [];
  const conns: Conn[] = [];
  for (const [offset, date] of [
    [-1440, shiftDate(today, -1)],
    [0, today],
    [1440, shiftDate(today, 1)],
  ] as const) {
    for (const [code, runs] of Object.entries(RAIL.trains)) {
      for (const [service, p, start] of runs) {
        if (!runsOn(service, date, start)) continue;
        const pattern = RAIL.patterns[p];
        const times = pattern.at.map((t) => start + t + offset);
        const id = trips.push({ code, date, stops: pattern.stops, times }) - 1;
        for (let i = 0; i + 1 < pattern.stops.length; i++) {
          conns.push({ dep: times[i], arr: times[i + 1], from: pattern.stops[i], to: pattern.stops[i + 1], trip: id, i });
        }
      }
    }
  }
  conns.sort((a, b) => a.dep - b.dep);
  const byArrival = [...conns].sort((a, b) => b.arr - a.arr);
  day = { date: today, trips, conns, byArrival };
  return day;
}

type Step =
  | { kind: 'train'; trip: number; i: number; j: number }
  | { kind: 'link'; from: string; to: string; mins: number; via: string };

/** Earliest-arrival journey leaving `from` at or after `t0`, as steps, or null. */
function scan(t: ReturnType<typeof timetable>, from: string, to: string, t0: number): Step[] | null {
  // ready: when you can board at a station (arrival plus time to change).
  const ready = new Map<string, number>([[from, t0]]);
  const reachedBy = new Map<string, Step>();
  const boarded = new Map<number, number>(); // trip -> stop index boarded at
  for (const l of links.get(from) ?? []) {
    ready.set(l.to, t0 + l.mins);
    reachedBy.set(l.to, { kind: 'link', from, to: l.to, mins: l.mins, via: l.via });
  }
  const best = () => ready.get(to) ?? Infinity;

  // Binary search to the first connection at t0.
  let lo = 0;
  let hi = t.conns.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t.conns[mid].dep < t0) lo = mid + 1;
    else hi = mid;
  }
  for (let k = lo; k < t.conns.length; k++) {
    const c = t.conns[k];
    if (c.dep >= best()) break;
    if (!boarded.has(c.trip) && (ready.get(c.from) ?? Infinity) <= c.dep) boarded.set(c.trip, c.i);
    const at = boarded.get(c.trip);
    if (at === undefined) continue;
    const arrivedReady = c.to === to ? c.arr : c.arr + CHANGE_MINS;
    if (arrivedReady < (ready.get(c.to) ?? Infinity)) {
      ready.set(c.to, arrivedReady);
      reachedBy.set(c.to, { kind: 'train', trip: c.trip, i: at, j: c.i + 1 });
      for (const l of links.get(c.to) ?? []) {
        const via = c.arr + l.mins;
        if (via < (ready.get(l.to) ?? Infinity) && l.to !== from) {
          ready.set(l.to, via);
          reachedBy.set(l.to, { kind: 'link', from: c.to, to: l.to, mins: l.mins, via: l.via });
        }
      }
    }
  }
  if (!reachedBy.has(to)) return null;

  const steps: Step[] = [];
  let here = to;
  while (here !== from && steps.length < 8) {
    const step = reachedBy.get(here);
    if (!step) return null;
    steps.unshift(step);
    here = step.kind === 'link' ? step.from : t.trips[step.trip].stops[step.i];
  }
  return here === from ? steps : null;
}

/**
 * The same search backwards: the latest journey that still reaches `to` by
 * `deadline`. Run after scan(), so you don't take a train tonight only to wait
 * at Heuston for tomorrow's first train.
 */
function scanBack(t: ReturnType<typeof timetable>, from: string, to: string, deadline: number): Step[] | null {
  // latest: the latest you can arrive at a station by train and still make it.
  const latest = new Map<string, number>([[to, deadline]]);
  const next = new Map<string, Step>();
  const alighted = new Map<number, number>(); // trip -> stop index to get off at
  const setLatest = (station: string, time: number, step: Step) => {
    if (time > (latest.get(station) ?? -Infinity)) {
      latest.set(station, time);
      next.set(station, step);
    }
  };
  for (const l of links.get(to) ?? []) setLatest(l.to, deadline - l.mins, { kind: 'link', from: l.to, to, mins: l.mins, via: l.via });

  for (const c of t.byArrival) {
    if (c.arr > deadline) continue;
    if (c.arr < (latest.get(from) ?? -Infinity) - 60) break;
    // Get off at the first station that still works, not ride on and double back.
    if (c.arr <= (latest.get(c.to) ?? -Infinity)) alighted.set(c.trip, c.i + 1);
    const off = alighted.get(c.trip);
    if (off === undefined) continue;
    const boardBy = c.from === from ? c.dep : c.dep - CHANGE_MINS;
    setLatest(c.from, boardBy, { kind: 'train', trip: c.trip, i: c.i, j: off });
    for (const l of links.get(c.from) ?? []) {
      if (l.to !== to) setLatest(l.to, c.dep - l.mins, { kind: 'link', from: l.to, to: c.from, mins: l.mins, via: l.via });
    }
  }
  if (!next.has(from)) return null;
  const steps: Step[] = [];
  let here = from;
  while (here !== to && steps.length < 8) {
    const step = next.get(here);
    if (!step) return null;
    steps.push(step);
    here = step.kind === 'link' ? step.to : t.trips[step.trip].stops[step.j];
  }
  return here === to ? steps : null;
}

/** Departure time of the leg after a wait over MAX_WAIT, or null when there's none. */
function longWait(t: ReturnType<typeof timetable>, steps: Step[]) {
  let ready: number | null = null;
  for (const s of steps) {
    if (s.kind === 'link') {
      if (ready !== null) ready += s.mins;
      continue;
    }
    const dep = t.trips[s.trip].times[s.i];
    if (ready !== null && dep - ready > MAX_WAIT) return dep;
    ready = t.trips[s.trip].times[s.j];
  }
  return null;
}

const ROW_DATE = (yyyymmdd: string) => {
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+yyyymmdd.slice(4, 6) - 1];
  return `${+yyyymmdd.slice(6, 8)} ${m} ${yyyymmdd.slice(0, 4)}`;
};

type ChangeDay = { date: string; arr: number; actArr: number; dep: number; actDep: number };
/** Fewer recorded days than this say too little to show. */
const MIN_CHANGE_DAYS = 3;
/** Least time to get from one train to another at the same station, as for `risk`. */
const TIGHT_MINS = 2;

/**
 * On how many recorded days you'd have made a change: the first train got in
 * with `need` minutes to spare before the second left. Days when either ran to
 * a different timetable (weekends, say) are left out. `gap` is today's
 * scheduled minutes between the two.
 */
async function changeOdds(a: string, at: string, b: string, bt: string, need: number, gap: number) {
  const q = new URLSearchParams({ a, at, b, bt });
  // Nice to have: don't hold up the journeys for it.
  const got = await recorder<{ days: ChangeDay[] }>(`/change?${q}`, 3600, 2_000).catch(() => null);
  const days = (got?.days ?? []).filter((d) => Math.abs((d.dep - d.arr) / 60 - gap) <= 3);
  if (days.length < MIN_CHANGE_DAYS) return undefined;
  return { made: days.filter((d) => d.actDep - d.actArr >= need * 60).length, days: days.length };
}

/** Up to three journeys with at least one change, earliest arrival first, with live times where known. */
export async function connections(from: string, to: string): Promise<Itinerary[]> {
  const { date, minutes: now } = irishNow();
  const t = timetable(date);

  const found: Step[][] = [];
  let t0 = now;
  for (let n = 0; n < OPTIONS * 4 && found.length < OPTIONS; n++) {
    const earliest = scan(t, from, to, t0);
    if (!earliest) break;
    const last = earliest[earliest.length - 1];
    const arrival = last.kind === 'train' ? t.trips[last.trip].times[last.j] : NaN;
    // Leave as late as still gets there then; fall back to the forward result.
    const steps = (Number.isFinite(arrival) && scanBack(t, from, to, arrival)) || earliest;
    const firstTrain = steps.find((s) => s.kind === 'train');
    if (!firstTrain || firstTrain.kind !== 'train') break;
    const leadIn = steps[0].kind === 'link' ? steps[0].mins : 0;
    // Next search: leave just after this one's first train.
    t0 = t.trips[firstTrain.trip].times[firstTrain.i] - leadIn + 1;

    const wait = longWait(t, steps);
    if (wait !== null) {
      // Skip to shortly before the train after the wait.
      t0 = Math.max(t0, wait - MAX_WAIT);
      continue;
    }
    const stations = steps.map((s) => (s.kind === 'link' ? s.from : t.trips[s.trip].stops[s.i]));
    if (new Set(stations).size !== stations.length) continue;
    // Direct trains are listed already.
    if (steps.length > 1 && steps.filter((s) => s.kind === 'train').length <= 3) found.push(steps);
  }

  // Live movements for train legs leaving soon.
  const trainSteps = found.flat().filter((s): s is Extract<Step, { kind: 'train' }> => s.kind === 'train');
  const wanted = new Map<string, { code: string; date: string }>();
  for (const s of trainSteps) {
    const trip = t.trips[s.trip];
    if (trip.times[s.i] - now <= LIVE_HORIZON) wanted.set(`${trip.code}|${trip.date}`, trip);
  }
  const live = new Map(
    await Promise.all(
      [...wanted].map(async ([key, trip]) => [key, await trainMovements(trip.code, ROW_DATE(trip.date)).catch(() => [])] as const),
    ),
  );

  // Each change's record, keyed by the two trains.
  const odds = new Map<string, { made: number; days: number }>();
  await Promise.all(
    found.flatMap((steps) => {
      const jobs: Promise<void>[] = [];
      let prev: Extract<Step, { kind: 'train' }> | null = null;
      let walk = 0;
      for (const s of steps) {
        if (s.kind === 'link') {
          walk += s.mins;
          continue;
        }
        if (prev) {
          const [x, y] = [t.trips[prev.trip], t.trips[s.trip]];
          const [i, j] = [prev.j, s.i];
          jobs.push(
            changeOdds(x.code, x.stops[i], y.code, y.stops[j], walk || TIGHT_MINS, y.times[j] - x.times[i]).then((o) => {
              if (o) odds.set(`${x.code}|${y.code}`, o);
            }),
          );
        }
        prev = s;
        walk = 0;
      }
      return jobs;
    }),
  );

  return found.map((steps) => {
    let before: string | null = null;
    const legs: ItineraryLeg[] = [];
    for (const s of steps) {
      if (s.kind === 'link') {
        legs.push({ kind: 'link', from: byName.get(s.from) ?? s.from, to: byName.get(s.to) ?? s.to, minutes: s.mins, via: s.via });
        continue;
      }
      const trip = t.trips[s.trip];
      let dep = trip.times[s.i];
      let arr = trip.times[s.j];
      let late: number | undefined;
      let isLive = false;
      let left: string | undefined;
      const moves = live.get(`${trip.code}|${trip.date}`);
      if (moves?.length) {
        const ordered = [...moves].sort((a, b) => Number(a.LocationOrder) - Number(b.LocationOrder));
        const board = ordered.find((m) => text(m.LocationCode) === trip.stops[s.i] && ['O', 'S'].includes(text(m.LocationType)));
        const alight = ordered.find((m) => text(m.LocationCode) === trip.stops[s.j] && ['S', 'D'].includes(text(m.LocationType)));
        const expDep = board && mins(text(board.ExpectedDeparture));
        const schDep = board && mins(text(board.ScheduledDeparture));
        const expArr = alight && (mins(text(alight.ExpectedArrival)) ?? mins(text(alight.ScheduledArrival)));
        if (expDep != null && expArr != null) {
          dep = after(expDep, dep);
          arr = after(expArr, arr);
          if (schDep != null) late = dep - after(schDep, dep);
          isLive = true;
        }
        const went = board ? leftAt(ordered, ordered.indexOf(board)) : null;
        if (went !== null) left = clock(went);
      }
      const last = trip.stops[trip.stops.length - 1];
      legs.push({
        kind: 'train',
        code: trip.code,
        // DART train codes start with E.
        dart: /^E/.test(trip.code),
        destination: byName.get(last) ?? last,
        from: byName.get(trip.stops[s.i]) ?? trip.stops[s.i],
        to: byName.get(trip.stops[s.j]) ?? trip.stops[s.j],
        depart: clock(dep),
        arrive: clock(arr),
        departMins: dep,
        arriveMins: arr,
        stops: s.j - s.i - 1,
        late,
        live: isLive,
        left,
        odds: before ? odds.get(`${before}|${trip.code}`) : undefined,
      });
      before = trip.code;
    }

    // Times the whole journey from its train legs; a link adds its minutes.
    const trains = legs.filter((l): l is Extract<ItineraryLeg, { kind: 'train' }> => l.kind === 'train');
    const lead = legs[0].kind === 'link' ? legs[0].minutes : 0;
    const tail = legs[legs.length - 1].kind === 'link' ? (legs[legs.length - 1] as { minutes: number }).minutes : 0;
    const start = trains[0].departMins - lead;
    const end = trains[trains.length - 1].arriveMins + tail;

    // A change is at risk when the live arrival leaves less than two minutes,
    // after any link between the two trains.
    let risk = false;
    for (let k = 1; k < legs.length; k++) {
      const next = legs[k];
      if (next.kind !== 'train') continue;
      let prevArr: number | null = null;
      let gap = 0;
      for (let b = k - 1; b >= 0; b--) {
        const p = legs[b];
        if (p.kind === 'link') gap += p.minutes;
        else {
          prevArr = p.arriveMins;
          break;
        }
      }
      if (prevArr !== null && next.departMins - (prevArr + gap) < TIGHT_MINS) risk = true;
    }

    return {
      depart: clock(start),
      arrive: clock(end),
      departIn: Math.max(0, start - now),
      arriveIn: end - now,
      duration: end - start,
      changes: trains.length - 1 + legs.filter((l) => l.kind === 'link').length,
      legs,
      risk: risk || undefined,
      day: start >= 1440 ? ('tomorrow' as const) : ('today' as const),
    };
  });
}
