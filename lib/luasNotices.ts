import type { LuasBrief } from './journeys';

// Luas puts a fortnight's hours for both lines in one long notice. These pick
// out one line and one day: today's, or the next the notice covers. A notice
// they can't read returns null and is shown like any other.

type Line = 'Red' | 'Green';
type Briefs = Record<Line, LuasBrief>;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LINE_OF: Record<string, Line> = { tallaght: 'Red', saggart: 'Red', 'the point': 'Red', 'brides glen': 'Green', broombridge: 'Green' };
const STOP = 'Tallaght|Saggart|The Point|Brides Glen|Broombridge';
/** Trams from here run outbound, as Luas's live times put it; from the other ends, inbound. */
const OUTBOUND = /^(?:The Point|Broombridge)$/i;
type Run = { from: string; to?: string; times: string };
/** Under a direction's heading the far end is enough: "To Saggart", or "From Saggart" coming in. */
const byDirection = (runs: Run[]): Pick<LuasBrief, 'inbound' | 'outbound'> => ({
  inbound: runs.filter((r) => !OUTBOUND.test(r.from)).map((r) => [`From ${r.from}`, r.times]),
  outbound: runs.filter((r) => OUTBOUND.test(r.from)).map((r) => [r.to ? `To ${r.to}` : `From ${r.from}`, r.times]),
});
const HOLIDAY = /Christmas (?:Eve|Day)|St\.? Stephen.s Day|New Year.s (?:Eve|Day)/;

/** Notices give no year, so take the one that puts the date nearest today (YYYYMMDD). */
function dated(day: string, month: string, today: string) {
  const m = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
  if (m < 0) return null;
  const ref = Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6));
  const year = +today.slice(0, 4);
  const best = [year - 1, year, year + 1].map((y) => Date.UTC(y, m, +day)).sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref))[0];
  return new Date(best).toISOString().slice(0, 10).replace(/-/g, '');
}
const named = (d: string, options: Intl.DateTimeFormatOptions) =>
  new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6))).toLocaleDateString('en-IE', { timeZone: 'UTC', ...options }).replace(',', '');
const fullDay = (d: string) => named(d, { weekday: 'long', day: 'numeric', month: 'long' });
const next = (d: string) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6) + 1)).toISOString().slice(0, 10).replace(/-/g, '');

/** "26:30" is half past two the next morning. */
const time = (t: string) => t.replace(/^\d+/, (h) => String(+h % 24).padStart(2, '0'));

/** "Services running Sunday Operating Hours and Frequency" is "Sunday timetable". */
const headline = (s: string) =>
  s
    .replace(/^Services running (\w+) Operating Hours and Frequency/i, '$1 timetable')
    .replace(/^Services running from (\S+) .*/i, 'trams from $1')
    .replace(/^Services end/i, 'trams end')
    .replace(/^No Luas services/i, 'no trams')
    .trim();

/** Opening hours by day: "Christmas Eve Thursday 24 December: Services end at 20:00 Tallaght Eastbound 05:30 – 20:00 …" */
function hours(text: string, today: string): Briefs | 'over' | null {
  type Day = { dates: string[]; name?: string; head: string; rows: Record<Line, Run[]> };
  const days: Day[] = [];
  const row = new RegExp(`(${STOP}) (?:East|West|North|South)bound(?: ?[/–-] ?(${STOP}))? (\\d{1,2}:\\d{2}) ?[–-] ?(\\d{1,2}:\\d{2})`, 'gi');
  for (const l of text.split('\n')) {
    const [, when, rest] = /^([^:]{5,70}): (.+)$/.exec(l) ?? [];
    if (!when) continue;
    const dates = [...when.matchAll(/(\d{1,2}) ([A-Z][a-z]+)/g)].flatMap((m) => dated(m[1], m[2], today) ?? []);
    if (!dates.length) continue;
    const rows: Day['rows'] = { Red: [], Green: [] };
    let first = rest.length;
    for (const m of rest.matchAll(row)) {
      first = Math.min(first, m.index);
      rows[LINE_OF[m[1].toLowerCase()]].push({ from: m[1], to: m[2], times: `${time(m[3])} – ${time(m[4])}` });
    }
    days.push({ dates, name: HOLIDAY.exec(when)?.[0], head: headline(rest.slice(0, first)), rows });
  }
  // Every day but one without trams must have times for both lines, or it was misread.
  if (days.length < 2 || days.some((d) => d.head !== 'no trams' && (!d.rows.Red.length || !d.rows.Green.length))) return null;
  const date = days.flatMap((d) => d.dates).filter((d) => d >= today).sort()[0];
  if (!date) return 'over';
  const on = (d: string) => days.find((x) => x.dates.includes(d));
  const day = on(date)!;
  const after = on(next(date));
  const brief = (line: Line): LuasBrief => ({
    title: `${day.name ?? fullDay(date)}: ${day.head}`,
    ...(day.rows[line].length && { intro: `${line} Line, first and last trams from each terminus` }),
    ...byDirection(day.rows[line]),
    ...(after && { next: `${date === today ? 'Tomorrow' : 'The day after'}, ${after.name ?? fullDay(next(date))}: ${after.head}.` }),
  });
  return { Red: brief('Red'), Green: brief('Green') };
}

/** Night Luas: "Westbound from The Point to Tallaght Night Luas on Thu 31 Dec at 01:00, 02:00 & 03:00 …" */
function night(text: string, today: string): Briefs | 'over' | null {
  const heads = [...text.matchAll(new RegExp(`(?:East|West|North|South)bound from (${STOP}) to (${STOP})`, 'gi'))];
  const found: { date: string; line: Line; run: Run }[] = [];
  heads.forEach((h, k) => {
    const part = text.slice(h.index, heads[k + 1]?.index);
    for (const m of part.matchAll(/Night Luas on \w{3} (\d{1,2}) (\w{3}) (?:at ((?:\d{2}:\d{2}[, &]*)+)|(every \d+ mins from \d{2}:\d{2} to \d{2}:\d{2}))/g)) {
      const date = dated(m[1], m[2], today);
      const times = m[3] ? m[3].trim().replace(/ & /, ', ') : m[4].replace(/^every (\d+) mins from (\S+) to (\S+)/, '$2 – $3, every $1 min');
      if (date) found.push({ date, line: LINE_OF[h[1].toLowerCase()], run: { from: h[1], to: h[2], times } });
    }
  });
  if (!found.length) return null;
  const date = found.map((f) => f.date).filter((d) => d >= today).sort()[0];
  if (!date) return 'over';
  const brief = (line: Line): LuasBrief => ({
    title: `Night Luas: ${fullDay(date)}`,
    intro: `${line} Line, ${named(next(date), { weekday: 'long' })} morning, times from each terminus`,
    ...byDirection(found.filter((f) => f.date === date && f.line === line).map((f) => f.run)),
  });
  return { Red: brief('Red'), Green: brief('Green') };
}

/**
 * Each line's part of a Luas notice, 'over' when its last day has passed, or
 * null when it isn't one of these. `minutes` after midnight, since a night's
 * trams run into the next date.
 */
export function luasBriefs(title: string, text: string, today: string, minutes: number): Briefs | 'over' | null {
  if (!/night luas/i.test(title)) return hours(text, today);
  const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6) - (minutes < 4 * 60 ? 1 : 0)));
  return night(text, d.toISOString().slice(0, 10).replace(/-/g, ''));
}

/** The one line a notice names, if it names only one. */
export function onlyLine(text: string): Line | undefined {
  const [red, green] = [/\bred line/i.test(text), /\bgreen line/i.test(text)];
  return red === green ? undefined : red ? 'Red' : 'Green';
}
