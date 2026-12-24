import 'server-only';
import holidays from '@/data/rail-holidays.json';
import { routeInfo, routeKey } from './buses';
import type { ServiceAlert } from './journeys';
import { luasBriefs, onlyLine } from './luasNotices';
import { ntaFeed } from './nta';
import { summaries } from './summary';
import { irishNow, STATIONS } from './plan';

// Planned changes: diversions, closed stops, temporary timetables, holiday
// hours. Operators publish them in NTA's GTFS-Realtime Alerts feed. It has no
// Irish Rail alert for Christmas, so those come from data/rail-holidays.json,
// typed in from TFI's page, which also corrects the timetable (see runsOn).

/** Show a change this long before it starts. */
const AHEAD = 7 * 86_400;
const RAIL_AGENCY = 'IR';
const LUAS_AGENCY = '10000';

type Text = { translation?: { text?: string }[] };
type Feed = {
  entity?: {
    id: string;
    alert?: {
      active_period?: { start?: string; end?: string }[];
      informed_entity?: { agency_id?: string; route_id?: string; stop_id?: string }[];
      header_text?: Text;
      description_text?: Text;
    };
  }[];
};

const say = (t?: Text) => (t?.translation?.[0]?.text ?? '').replace(/\s+/g, ' ').trim();

const DAY = '(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day';
const HOLIDAY = '(?:Christmas (?:Eve|Day)|St\\.? Stephen.s Day|New Year.s (?:Eve|Day))';
/**
 * The feed flattens each notice to one long line. Start a new one at bullets,
 * at each day of a list of days, and at each train of a list of trains.
 */
function lines(text: string) {
  return text
    .replace(/\s*•\s*/g, '\n• ')
    .replace(new RegExp(`\\s+(?=(?:${HOLIDAY},? )?${DAY},? \\d{1,2} [A-Z][a-z]+\\b[^.:]{0,40}:)`, 'g'), (m, at: number, all: string) =>
      // Not between "Christmas Eve" and its date, or in "29 December and Wednesday 30 December:".
      /(?:Eve|Day|and),?$/.test(all.slice(0, at)) ? m : '\n',
    )
    .replace(/\s+(?=\d{2}:\d{2} ?hrs [A-Z][A-Za-z ]{2,30}? to )/g, '\n')
    .trim();
}

const HOLIDAYS = /christmas|new year|easter|bank holiday|st\.? patrick.s day/i;
const CLOSED = /clos(?:ure|ed)|unable to serve|not (?:be |being )?(?:in (?:use|operation)|serv(?:ed|ing))/i;
const CHANGED = /diver(?:t|sion)|timetable|revised|delay|chang|disrupt/i;
/** The feed marks every alert's effect "unknown", so go by the title, then the text. */
function kindOf(title: string, text: string): ServiceAlert['kind'] {
  for (const s of [title, text]) {
    if (HOLIDAYS.test(s)) return 'holiday';
    if (CLOSED.test(s)) return 'closed';
    if (CHANGED.test(s)) return 'changed';
  }
  return 'info';
}

/** Station names as an alert would write them: "Dublin Connolly" is often just "Connolly". */
const NAMES = STATIONS.map(([code, name]) => {
  const short = name.replace(/^Dublin /, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [code, new RegExp(`\\b${short}\\b`, 'i')] as const;
});
const stationsIn = (text: string) => NAMES.filter(([, re]) => re.test(text)).map(([code]) => code);

/** Today's holiday notice alone: tomorrow's replaces it at midnight. */
function holiday(): ServiceAlert[] {
  const { date } = irishNow();
  const today = (holidays.days as Record<string, { title: string; text: string }>)[date];
  if (!today) return [];
  return [
    {
      id: `rail-holiday-${date}`,
      mode: 'rail',
      kind: 'holiday',
      title: today.title,
      text: today.text,
      source: { label: 'Transport for Ireland', url: holidays.source },
    },
  ];
}

/** `partial` when NTA's feed didn't answer, leaving only the holiday notice; `waiting` when summaries are still to be written. */
export async function alerts(): Promise<{ alerts: ServiceAlert[]; partial?: true; waiting?: true }> {
  const feed = process.env.NTA_API_KEY ? await ntaFeed<Feed>('Alerts').catch(() => null) : null;
  const now = Date.now() / 1000;
  const found: ServiceAlert[] = [];
  for (const { id, alert: a } of feed?.data.entity ?? []) {
    if (!a) continue;
    const periods = a.active_period ?? [];
    const on = !periods.length || periods.some((p) => Number(p.start ?? 0) - AHEAD <= now && (!Number(p.end) || Number(p.end) > now));
    const title = say(a.header_text);
    if (!on || !title) continue;
    const about = a.informed_entity ?? [];
    const agencies = new Set(about.map((e) => e.agency_id));
    const raw = say(a.description_text);
    const mode = agencies.has(RAIL_AGENCY) ? 'rail' : agencies.has(LUAS_AGENCY) ? 'luas' : 'bus';
    const routes = [
      ...new Set(
        about.flatMap((e) => {
          const r = e.route_id ? routeInfo(routeKey(e.route_id)) : undefined;
          return r ? [`${r.operator}|${r.name}`] : [];
        }),
      ),
    ];
    const text = lines(raw);
    const today = irishNow();
    const briefs = mode === 'luas' ? luasBriefs(title, text, today.date, today.minutes) : null;
    if (briefs === 'over') continue;
    found.push({
      id,
      mode,
      kind: kindOf(title, raw),
      title,
      text,
      ...(briefs && { briefs }),
      ...(mode === 'luas' && { line: onlyLine(`${title} ${raw}`) }),
      ...(mode === 'rail' && { stations: stationsIn(`${title} ${raw}`) }),
      ...(mode === 'bus' && { routes, stops: about.flatMap((e) => (e.stop_id ? [e.stop_id] : [])) }),
    });
  }
  const short = await summaries(found.map((a) => (a.briefs ? { title: a.title, text: '' } : a)));
  return {
    alerts: [...holiday(), ...found.map((a, i) => (short.found[i] ? { ...a, summary: short.found[i] } : a))],
    ...(!feed && { partial: true as const }),
    ...(short.waiting && { waiting: true as const }),
  };
}
