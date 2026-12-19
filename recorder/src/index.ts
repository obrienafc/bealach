// Bealach recorder: keeps every Irish Rail train's scheduled and actual times,
// so Bealach can say how punctual a train, station or line really is. No one
// publishes that per train in Ireland; Irish Rail and the NTA only give
// network averages.
//
// Every minute it reads Irish Rail's list of current trains (one request).
// A train is recorded once it has finished: the feed marks it T (terminated),
// or it has been missing from the feed for three runs in a row. Then its
// movements are fetched once and its stops written to D1. That's about one
// extra request per train per day, roughly a thousand a day.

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
    arrivalDelay: reachedDestination && last.sched_arr !== null ? last.act_arr! - last.sched_arr : null,
  };
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const feedDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTH_NAMES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

async function record(env: Env, date: string, code: string): Promise<'recorded' | 'empty'> {
  const xml = await get(`/getTrainMovementsXML?TrainId=${encodeURIComponent(code)}&TrainDate=${encodeURIComponent(feedDate(date))}`);
  const run = parseMovements(xml);
  if (!run) return 'empty';
  const now = Math.floor(Date.now() / 1000);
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

  const pending = (await env.DB.prepare('SELECT date, code, terminated, misses, attempts FROM seen WHERE recorded = 0').all<Pending>())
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
  for (const p of due.slice(0, PER_RUN)) {
    try {
      const result = await record(env, p.date, p.code);
      if (result === 'recorded') recorded++;
      else throw new Error('no movements');
    } catch (err) {
      failed++;
      // Give up after a few tries; mark it so it stops being retried.
      const giveUp = p.attempts + 1 >= MAX_ATTEMPTS ? ', recorded = -1' : '';
      await env.DB.prepare(`UPDATE seen SET attempts = attempts + 1${giveUp} WHERE date = ? AND code = ?`).bind(p.date, p.code).run();
      console.warn(`Couldn't record ${p.code} on ${p.date}: ${(err as Error).message}`);
    }
  }
  return { feed: feed.length, pending: pending.length, due: due.length, recorded, failed };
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
