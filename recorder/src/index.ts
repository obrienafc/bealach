// Bealach recorder: keeps every Irish Rail train's scheduled and actual times,
// so Bealach can say how punctual a train, station or line really is. No one
// publishes that per train in Ireland; Irish Rail and the NTA only give
// network averages.
//
// Every minute it reads Irish Rail's list of current trains (one request).
// A train is recorded once it has finished: the feed marks it T (terminated),
// or it has been missing from the feed for three runs in a row. Then its
// movements are fetched and its stops written to D1. The feed often says a
// train has finished before its arrival is filled in, so a run without one is
// tried again later, until a few hours after it was due.

export interface Env {
  DB: D1Database;
  /** NTA developer key, set with `wrangler secret put NTA_API_KEY`. Without it, buses aren't sampled. */
  NTA_API_KEY?: string;
}

const BASE = 'https://api.irishrail.ie/realtime/realtime.asmx';
const HEADERS = { 'User-Agent': 'Bealach recorder (+https://github.com/obrienafc/bealach)' };
/** Movement lookups per run, so one run stays well inside the CPU and subrequest limits. */
const PER_RUN = 20;
const MISSES_BEFORE_RECORDING = 3;
const MAX_ATTEMPTS = 5;
/** Keep waiting for a missing arrival until this long after it was due, then record what there is. */
const WAIT_FOR_ARRIVAL = 4 * 3600;
/** Below this many trains the feed is probably broken, so absences aren't trusted. */
const MIN_FEED = 5;

// ---------------------------------------------------------------- XML

/** Irish Rail's XML is flat: a list of records, each a run of <Tag>value</Tag>. */
export function records(xml: string, tag: string): Record<string, string>[] {
  const out: Record<string, string>[] = [];
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g');
  for (const m of xml.matchAll(re)) {
    const row: Record<string, string> = {};
    for (const f of m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)) row[f[1]] = decode(f[2]).trim();
    out.push(row);
  }
  return out;
}
const decode = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");

async function get(path: string) {
  const res = await fetch(BASE + path, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Irish Rail returned ${res.status} for ${path}`);
  return res.text();
}

// ---------------------------------------------------------------- dates and times

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "19 Dec 2026" to "2026-12-19". */
export function isoDate(s: string): string | null {
  const [d, mon, y] = s.trim().split(/\s+/);
  const m = MONTHS.indexOf((mon ?? '').toLowerCase()) + 1;
  if (!m || !/^\d{4}$/.test(y ?? '') || !/^\d{1,2}$/.test(d ?? '')) return null;
  return `${y}-${String(m).padStart(2, '0')}-${d.padStart(2, '0')}`;
}

/** "22:16:24" to seconds after midnight; null for blanks and the "00:00:00" placeholder. */
export function seconds(hms: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec((hms ?? '').trim());
  if (!m || hms!.trim().startsWith('00:00:00')) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}

/** Puts a clock time on the service day: a train that left at 23:30 reaches 00:20 at 87600. */
export function onServiceDay(t: number | null, start: number | null): number | null {
  if (t === null) return null;
  if (start !== null && t < start - 6 * 3600) return t + 86400;
  return t;
}

/** Epoch seconds of a service day's start (noon minus 12 hours, Irish time), from YYYY-MM-DD or YYYYMMDD. */
export function dayStart(date: string): number {
  const d = date.replace(/-/g, '');
  const noon = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), 12);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', hour: '2-digit', hourCycle: 'h23' }).format(noon));
  return noon / 1000 - (hour - 12) * 3600 - 12 * 3600;
}

// ---------------------------------------------------------------- recording

type Stop = {
  seq: number;
  station: string;
  type: string;
  sched_arr: number | null;
  sched_dep: number | null;
  act_arr: number | null;
  act_dep: number | null;
};

/** A finished train's stops, from its movements. Timing points (T) are left out. */
export function parseMovements(xml: string) {
  const rows = records(xml, 'objTrainMovements').sort((a, b) => Number(a.LocationOrder) - Number(b.LocationOrder));
  if (!rows.length) return null;
  const start = seconds(rows[0].ScheduledDeparture);
  const stops: (Stop & { name: string })[] = [];
  for (const r of rows) {
    const type = r.LocationType;
    if (!['O', 'S', 'D'].includes(type)) continue;
    stops.push({
      seq: Number(r.LocationOrder),
      station: r.LocationCode,
      name: r.LocationFullName,
      type,
      sched_arr: type === 'O' ? null : onServiceDay(seconds(r.ScheduledArrival), start),
      sched_dep: type === 'D' ? null : onServiceDay(seconds(r.ScheduledDeparture), start),
      act_arr: type === 'O' ? null : onServiceDay(seconds(r.Arrival), start),
      act_dep: type === 'D' ? null : onServiceDay(seconds(r.Departure), start),
    });
  }
  if (stops.length < 2) return null;
  const first = stops[0];
  const last = stops[stops.length - 1];
  // Irish Rail types some final arrivals in by hand, to the minute. Where the
  // train was tracked up to there (Heuston, Galway, Cork) they're real. Where
  // it wasn't (Belfast, Waterford) they're mostly just the scheduled time, and
  // counting those would make trains look punctual, so they're left out.
  const before = stops[stops.length - 2];
  const typed = rows[rows.length - 1].AutoArrival !== '1' && last.act_arr !== null && last.act_arr % 60 === 0;
  if (typed && before.act_arr === null && before.act_dep === null) last.act_arr = null;
  const reached = [...stops].reverse().find((s) => s.act_arr !== null || s.act_dep !== null);
  const reachedDestination = last.act_arr !== null;
  return {
    stops,
    origin: first.station,
    originName: first.name,
    destination: last.station,
    destinationName: last.name,
    schedDepart: first.sched_dep,
    lastStation: reached?.station ?? null,
    reachedDestination,
    /** Irish Rail has an arrival, measured or not: nothing more to wait for. */
    settled: seconds(rows[rows.length - 1].Arrival) !== null,
    schedArrive: last.sched_arr,
    arrivalDelay: reachedDestination && last.sched_arr !== null ? last.act_arr! - last.sched_arr : null,
  };
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const feedDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTH_NAMES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

async function record(env: Env, date: string, code: string): Promise<'recorded' | 'empty' | 'early'> {
  const xml = await get(`/getTrainMovementsXML?TrainId=${encodeURIComponent(code)}&TrainDate=${encodeURIComponent(feedDate(date))}`);
  const run = parseMovements(xml);
  if (!run) return 'empty';
  const now = Math.floor(Date.now() / 1000);
  if (!run.settled && run.schedArrive !== null) {
    const due = dayStart(date) + run.schedArrive;
    if (now < due + WAIT_FOR_ARRIVAL) {
      const retry = Math.max(due + 5 * 60, now + 15 * 60);
      await env.DB.prepare('UPDATE seen SET retry_at = ? WHERE date = ? AND code = ?').bind(retry, date, code).run();
      return 'early';
    }
  }
  const statements = [
    env.DB.prepare(
      `INSERT OR REPLACE INTO trains (date, code, origin, destination, origin_name, destination_name, sched_depart,
         last_station, reached_destination, arrival_delay, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      date,
      code,
      run.origin,
      run.destination,
      run.originName,
      run.destinationName,
      run.schedDepart,
      run.lastStation,
      run.reachedDestination ? 1 : 0,
      run.arrivalDelay,
      now,
    ),
    ...run.stops.map((s) =>
      env.DB.prepare(
        `INSERT OR REPLACE INTO stops (date, code, seq, station, type, sched_arr, sched_dep, act_arr, act_dep)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(date, code, s.seq, s.station, s.type, s.sched_arr, s.sched_dep, s.act_arr, s.act_dep),
    ),
    env.DB.prepare('UPDATE seen SET recorded = 1 WHERE date = ? AND code = ?').bind(date, code),
  ];
  await env.DB.batch(statements);
  return 'recorded';
}

type Pending = { date: string; code: string; terminated: number; misses: number; attempts: number };

export async function tick(env: Env) {
  const now = Math.floor(Date.now() / 1000);
  const feed = records(await get('/getCurrentTrainsXML'), 'objTrainPositions')
    .map((t) => ({ code: t.TrainCode, date: isoDate(t.TrainDate ?? ''), status: t.TrainStatus }))
    .filter((t): t is { code: string; date: string; status: string } => Boolean(t.code && t.date));
  const inFeed = new Set(feed.map((t) => `${t.date}|${t.code}`));

  // New trains, and trains the feed now marks terminated. Both write only on change.
  const writes = feed.map((t) =>
    env.DB.prepare('INSERT OR IGNORE INTO seen (date, code, first_seen) VALUES (?, ?, ?)').bind(t.date, t.code, now),
  );
  for (const t of feed.filter((t) => t.status === 'T')) {
    writes.push(env.DB.prepare('UPDATE seen SET terminated = 1, misses = 0 WHERE date = ? AND code = ? AND terminated = 0').bind(t.date, t.code));
  }
  if (writes.length) await env.DB.batch(writes);

  const pending = (await env.DB.prepare('SELECT date, code, terminated, misses, attempts FROM seen WHERE recorded = 0 AND retry_at <= ?').bind(now).all<Pending>())
    .results;
  const trustAbsence = feed.length >= MIN_FEED;
  const due: Pending[] = [];
  const missed: D1PreparedStatement[] = [];
  for (const p of pending) {
    const present = inFeed.has(`${p.date}|${p.code}`);
    if (p.terminated || (!present && p.misses + 1 >= MISSES_BEFORE_RECORDING && trustAbsence)) due.push(p);
    else if (!present && trustAbsence) missed.push(env.DB.prepare('UPDATE seen SET misses = misses + 1 WHERE date = ? AND code = ?').bind(p.date, p.code));
    else if (present && p.misses) missed.push(env.DB.prepare('UPDATE seen SET misses = 0 WHERE date = ? AND code = ?').bind(p.date, p.code));
  }
  if (missed.length) await env.DB.batch(missed);

  let recorded = 0;
  let failed = 0;
  let early = 0;
  for (const p of due.slice(0, PER_RUN)) {
    try {
      const result = await record(env, p.date, p.code);
      if (result === 'recorded') recorded++;
      else if (result === 'early') early++;
      else throw new Error('no movements');
    } catch (err) {
      failed++;
      // Give up after a few tries; mark it so it stops being retried.
      const giveUp = p.attempts + 1 >= MAX_ATTEMPTS ? ', recorded = -1' : '';
      await env.DB.prepare(`UPDATE seen SET attempts = attempts + 1${giveUp} WHERE date = ? AND code = ?`).bind(p.date, p.code).run();
      console.warn(`Couldn't record ${p.code} on ${p.date}: ${(err as Error).message}`);
    }
  }
  return { feed: feed.length, pending: pending.length, due: due.length, recorded, early, failed };
}

// ---------------------------------------------------------------- typical delays

/** Runs looked at for /typical. Train codes repeat daily, so this is about four weeks of runs. */
const TYPICAL_DAYS = 28;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

/**
 * How late a train usually is at each of its stops, from its recorded runs:
 * the median, in seconds, of actual minus scheduled (arrival, or departure at
 * the origin). Medians, so one bad evening doesn't skew it.
 */
export async function typical(env: Env, code: string) {
  const { results } = await env.DB.prepare(
    `SELECT s.date, s.station, s.sched_arr, s.sched_dep, s.act_arr, s.act_dep
       FROM stops s
      WHERE s.code = ? AND s.date >= date('now', ?)`,
  )
    .bind(code, `-${TYPICAL_DAYS} days`)
    .all<{ date: string; station: string; sched_arr: number | null; sched_dep: number | null; act_arr: number | null; act_dep: number | null }>();
  const byStation = new Map<string, number[]>();
  const dates = new Set<string>();
  for (const r of results) {
    dates.add(r.date);
    const late =
      r.act_arr !== null && r.sched_arr !== null
        ? r.act_arr - r.sched_arr
        : r.act_dep !== null && r.sched_dep !== null
          ? r.act_dep - r.sched_dep
          : null;
    if (late === null) continue;
    byStation.set(r.station, [...(byStation.get(r.station) ?? []), late]);
  }
  const runs = await env.DB.prepare(
    `SELECT COUNT(*) AS runs, SUM(arrival_delay IS NOT NULL AND arrival_delay <= 300) AS on_time,
            SUM(reached_destination = 0) AS short
       FROM trains WHERE code = ? AND date >= date('now', ?)`,
  )
    .bind(code, `-${TYPICAL_DAYS} days`)
    .first<{ runs: number; on_time: number | null; short: number | null }>();
  return {
    code,
    days: TYPICAL_DAYS,
    runs: runs?.runs ?? 0,
    onTime: runs?.on_time ?? 0,
    short: runs?.short ?? 0,
    since: [...dates].sort()[0] ?? null,
    stops: Object.fromEntries([...byStation].map(([station, xs]) => [station, { late: median(xs), runs: xs.length }])),
  };
}

async function typicalResponse(env: Env, code: string) {
  if (!/^[A-Z0-9]{1,8}$/i.test(code)) return Response.json({ error: 'Give a train code, like ?code=E932' }, { status: 400 });
  return Response.json(await typical(env, code.toUpperCase()), {
    headers: { 'Cache-Control': 'public, max-age=900', 'Access-Control-Allow-Origin': '*' },
  });
}

// ---------------------------------------------------------------- history for the app

const json = (body: unknown, maxAge: number) =>
  Response.json(body, { headers: { 'Cache-Control': `public, max-age=${maxAge}`, 'Access-Control-Allow-Origin': '*' } });
const bad = (error: string) => Response.json({ error }, { status: 400 });
const CODE = /^[A-Z0-9]{1,8}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** /bus-day?date=YYYYMMDD: every trip seen that service day, as route -> [direction 0 starts, direction 1 starts]. */
async function busDay(env: Env, url: URL) {
  const date = url.searchParams.get('date') ?? '';
  if (!/^\d{8}$/.test(date)) return bad('Give ?date=YYYYMMDD');
  const from = dayStart(date);
  const [trips, samples] = await Promise.all([
    env.DB.prepare('SELECT route, dir, start FROM bus_trips WHERE date = ?').bind(date).all<{ route: string; dir: number; start: number }>(),
    env.DB.prepare('SELECT at FROM bus_samples WHERE at BETWEEN ? AND ? ORDER BY at').bind(from, from + 32 * 3600).all<{ at: number }>(),
  ]);
  const routes: Record<string, [number[], number[]]> = {};
  for (const t of trips.results) (routes[t.route] ??= [[], []])[t.dir ? 1 : 0].push(t.start);
  return json({ date, routes, samples: samples.results.map((s) => s.at) }, 600);
}

/** /punctuality: each train's record over the last four weeks, and the totals by route. */
async function punctuality(env: Env) {
  const since = `-${TYPICAL_DAYS} days`;
  const [trains, routes, first] = await Promise.all([
    env.DB.prepare(
      `SELECT code, origin_name AS origin, destination_name AS destination, sched_depart AS depart,
              COUNT(arrival_delay) AS runs, SUM(arrival_delay <= 300) AS on_time,
              ROUND(AVG(arrival_delay)) AS average, MAX(arrival_delay) AS worst
         FROM trains WHERE date >= date('now', ?)
        GROUP BY code, origin, destination, sched_depart HAVING COUNT(arrival_delay) >= 3
        ORDER BY on_time * 1.0 / runs, average DESC LIMIT 50`,
    ).bind(since).all(),
    env.DB.prepare(
      `SELECT origin_name AS origin, destination_name AS destination, substr(code, 1, 1) AS kind,
              COUNT(arrival_delay) AS runs, SUM(arrival_delay <= 300) AS on_time,
              ROUND(AVG(arrival_delay)) AS average, MAX(arrival_delay) AS worst
         FROM trains WHERE date >= date('now', ?)
        GROUP BY origin, destination, kind HAVING COUNT(arrival_delay) >= 10
        ORDER BY on_time * 1.0 / runs, average DESC LIMIT 60`,
    ).bind(since).all(),
    env.DB.prepare(
      `SELECT MIN(date) AS since, COUNT(arrival_delay) AS runs, SUM(arrival_delay <= 300) AS on_time
         FROM trains WHERE date >= date('now', ?)`,
    ).bind(since).first(),
  ]);
  return json({ ...first, trains: trains.results, routes: routes.results }, 3600);
}

/** /late: trains that reached their destination an hour or more late in the last two weeks. */
async function veryLate(env: Env) {
  const { results } = await env.DB.prepare(
    `SELECT date, code, origin, destination, origin_name, destination_name, sched_depart, arrival_delay
       FROM trains WHERE date >= date('now', '-14 days') AND arrival_delay >= 3600 ORDER BY date DESC, sched_depart DESC LIMIT 50`,
  ).all();
  return json({ trains: results }, 1800);
}

/**
 * /runs?from=CNLLY&to=HWTHJ&start=YYYY-MM-DD&end=YYYY-MM-DD: recorded trains
 * between two stations, with scheduled and actual times at both. Up to 14 days.
 * Reads each station's rows through its index and pairs them here; a join in
 * SQL would read every stop of every train.
 */
async function runs(env: Env, url: URL) {
  const [from, to] = ['from', 'to'].map((k) => (url.searchParams.get(k) ?? '').toUpperCase());
  const [start, end] = ['start', 'end'].map((k) => url.searchParams.get(k) ?? '');
  if (!CODE.test(from) || !CODE.test(to) || !DAY.test(start) || !DAY.test(end)) return bad('Give ?from, ?to, ?start and ?end');
  if ((Date.parse(end) - Date.parse(start)) / 86_400_000 > 13) return bad('Up to 14 days at a time');
  type Row = { date: string; code: string; seq: number; sched_arr: number | null; sched_dep: number | null; act_arr: number | null; act_dep: number | null };
  const at = (station: string) =>
    env.DB.prepare('SELECT date, code, seq, sched_arr, sched_dep, act_arr, act_dep FROM stops WHERE station = ? AND date BETWEEN ? AND ?')
      .bind(station, start, end)
      .all<Row>();
  const [a, b] = await Promise.all([at(from), at(to)]);
  const there = new Map(b.results.map((r) => [`${r.date}|${r.code}`, r]));
  const out = [];
  for (const r of a.results) {
    const x = there.get(`${r.date}|${r.code}`);
    if (!x || x.seq <= r.seq || r.sched_dep === null || x.sched_arr === null) continue;
    out.push({ date: r.date, code: r.code, dep: r.sched_dep, actDep: r.act_dep, arr: x.sched_arr, actArr: x.act_arr });
  }
  out.sort((p, q) => q.date.localeCompare(p.date) || p.dep - q.dep);
  return json({ runs: out }, 900);
}

/**
 * /change?a=P612&at=CNLLY&b=A814&bt=HSTON: on each recorded day both trains
 * ran, when the first got in and the second left (seconds after midnight).
 */
async function change(env: Env, url: URL) {
  const [a, at, b, bt] = ['a', 'at', 'b', 'bt'].map((k) => (url.searchParams.get(k) ?? '').toUpperCase());
  if (![a, at, b, bt].every((x) => CODE.test(x))) return bad('Give ?a, ?at, ?b and ?bt');
  const { results } = await env.DB.prepare(
    `SELECT x.date, x.sched_arr AS arr, x.act_arr AS actArr, y.sched_dep AS dep, y.act_dep AS actDep
       FROM stops x JOIN stops y ON y.code = ? AND y.date = x.date AND y.station = ?
      WHERE x.code = ? AND x.date >= date('now', ?) AND x.station = ? AND x.act_arr IS NOT NULL AND y.act_dep IS NOT NULL`,
  )
    .bind(b, bt, a, `-${TYPICAL_DAYS} days`, at)
    .all();
  return json({ days: results }, 3600);
}

// ---------------------------------------------------------------- worker

// ---------------------------------------------------------------- ghost buses

// Every third minute, read NTA's vehicle positions (one request) and note
// each trip that has a bus reporting. The Bealach app compares that with the
// timetable to say how many timetabled buses never showed up on live
// tracking. NTA's key allows about three calls a minute across all its
// feeds, shared with the app, so this takes one every three minutes.
const BUS_EVERY_MINUTES = 3;
const NTA_VEHICLES = 'https://api.nationaltransport.ie/gtfsr/v2/Vehicles?format=json';
/** Below this many buses the feed is probably broken; the sample isn't kept. */
const MIN_BUSES = 50;

export const routeKey = (id: string) => id.trim().replace(/[\s_]+/g, '_').toLowerCase();

type VehicleFeed = {
  entity?: {
    vehicle?: {
      trip?: { route_id?: string; direction_id?: number; start_time?: string; start_date?: string };
      vehicle?: { id?: string };
    };
  }[];
};

export async function sampleBuses(env: Env) {
  if (!env.NTA_API_KEY) return { skipped: 'no NTA_API_KEY' };
  const call = () =>
    fetch(NTA_VEHICLES, {
      headers: { 'x-api-key': env.NTA_API_KEY!, 'Cache-Control': 'no-cache', ...HEADERS },
      signal: AbortSignal.timeout(10_000),
    });
  let res = await call();
  // The key's limit is shared with the app, so a call can land in a busy
  // minute. Wait as long as NTA asks (up to 40 s) and try once more.
  if (res.status === 429) {
    const wait = Math.min(Number(res.headers.get('retry-after')) || 20, 40);
    await new Promise((r) => setTimeout(r, wait * 1000));
    res = await call();
  }
  if (!res.ok) return { skipped: `NTA returned ${res.status}` };
  const feed = (await res.json()) as VehicleFeed;
  const now = Math.floor(Date.now() / 1000);
  const trips = new Map<string, [string, string, number, number, string | null]>();
  for (const e of feed.entity ?? []) {
    const t = e.vehicle?.trip;
    const start = seconds(t?.start_time);
    if (!t?.route_id || start === null || !/^\d{8}$/.test(t.start_date ?? '')) continue;
    const row: [string, string, number, number, string | null] = [
      t.start_date!,
      routeKey(t.route_id),
      Number(t.direction_id ?? 0) === 1 ? 1 : 0,
      start,
      e.vehicle?.vehicle?.id ?? null,
    ];
    trips.set(row.slice(0, 4).join('|'), row);
  }
  if (trips.size < MIN_BUSES) return { skipped: `only ${trips.size} buses in the feed` };

  const insert = env.DB.prepare(
    'INSERT OR IGNORE INTO bus_trips (date, route, dir, start, first_seen, vehicle) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const statements = [...trips.values()].map(([d, r, dir, start, v]) => insert.bind(d, r, dir, start, now, v));
  statements.push(env.DB.prepare('INSERT OR IGNORE INTO bus_samples (at, vehicles) VALUES (?, ?)').bind(now, trips.size));
  const results = await env.DB.batch(statements);
  const added = results.reduce((n, r) => n + (r.meta.changes ?? 0), 0) - 1;
  return { buses: trips.size, newTrips: added };
}

/**
 * Trips seen on given service days for given routes, and when samples were
 * taken those days, for the app's reliability figures.
 */
async function busTripsResponse(env: Env, url: URL) {
  const dates = (url.searchParams.get('dates') ?? '').split(',').filter((d) => /^\d{8}$/.test(d)).slice(0, 14);
  const routes = (url.searchParams.get('routes') ?? '').split(',').map(routeKey).filter(Boolean).slice(0, 40);
  if (!dates.length || !routes.length) {
    return Response.json({ error: 'Give ?dates=YYYYMMDD,... and ?routes=...' }, { status: 400 });
  }
  const q = (n: number) => Array(n).fill('?').join(',');
  const first = [...dates].sort()[0];
  const firstMidnight = Math.floor(Date.UTC(+first.slice(0, 4), +first.slice(4, 6) - 1, +first.slice(6, 8)) / 1000);
  const [trips, samples] = await Promise.all([
    env.DB.prepare(`SELECT date, route, dir, start FROM bus_trips WHERE date IN (${q(dates.length)}) AND route IN (${q(routes.length)})`)
      .bind(...dates, ...routes)
      .all<{ date: string; route: string; dir: number; start: number }>(),
    // Samples from two hours before the earliest day's midnight (UTC) to now.
    env.DB.prepare('SELECT at FROM bus_samples WHERE at >= ? ORDER BY at').bind(firstMidnight - 7200).all<{ at: number }>(),
  ]);
  const seen: Record<string, string[]> = {};
  for (const t of trips.results) (seen[t.date] ??= []).push(`${t.route}|${t.dir}|${t.start}`);
  return Response.json(
    { seen, samples: samples.results.map((s) => s.at) },
    { headers: { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' } },
  );
}

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(tick(env).then((r) => console.log(JSON.stringify(r))));
    if (new Date(_event.scheduledTime).getUTCMinutes() % BUS_EVERY_MINUTES === 0) {
      ctx.waitUntil(
        sampleBuses(env)
          .then((r) => console.log(JSON.stringify({ buses: r })))
          .catch((err) => console.error('bus sample failed', err)),
      );
    }
  },

  // A small read-only summary, to check it's working, and /typical for the app.
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (url.pathname === '/typical') return typicalResponse(env, url.searchParams.get('code') ?? '');
    if (url.pathname === '/bus-trips') return busTripsResponse(env, url);
    if (url.pathname === '/bus-day') return busDay(env, url);
    if (url.pathname === '/punctuality') return punctuality(env);
    if (url.pathname === '/late') return veryLate(env);
    if (url.pathname === '/runs') return runs(env, url);
    if (url.pathname === '/change') return change(env, url);
    if (url.pathname !== '/') return new Response('Not found', { status: 404 });
    const [totals, today, latest] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS trains, MIN(date) AS since FROM trains').first(),
      env.DB.prepare(
        `SELECT COUNT(*) AS trains, SUM(reached_destination) AS completed,
                ROUND(AVG(CASE WHEN arrival_delay IS NOT NULL THEN arrival_delay <= 300 END) * 100, 1) AS on_time_pct
           FROM trains WHERE date = date('now')`,
      ).first(),
      env.DB.prepare(
        'SELECT code, origin_name, destination_name, arrival_delay, recorded_at FROM trains ORDER BY recorded_at DESC LIMIT 5',
      ).all(),
    ]);
    return Response.json(
      { totals, today, latest: latest.results },
      { headers: { 'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*' } },
    );
  },
} satisfies ExportedHandler<Env>;
