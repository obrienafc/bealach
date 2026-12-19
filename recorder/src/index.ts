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

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(tick(env).then((r) => console.log(JSON.stringify(r))));
  },

  // A small read-only summary, to check it's working, and /typical for the app.
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (url.pathname === '/typical') return typicalResponse(env, url.searchParams.get('code') ?? '');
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
