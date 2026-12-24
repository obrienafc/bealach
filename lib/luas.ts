import 'server-only';
import { XMLParser } from 'fast-xml-parser';
import stopsJson from '@/data/luas-stops.json';
import type { BusStop, StopBoard, StopDeparture } from './journeys';

// Luas stop times from TII's Luas forecast service: the same "due in X
// minutes" as the signs on the platforms. No key needed. Trams don't publish
// their positions, so they aren't on the map.

const BASE = 'https://luasforecasts.rpa.ie/xml/get.ashx';
const STOPS = stopsJson as unknown as [code: string, name: string, line: 'Red' | 'Green', lat: number, lon: number][];
const FRESH = 15_000;

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’]/g, '')
    .toLowerCase();

const toStop = ([code, name, line, lat, lon]: (typeof STOPS)[number]): BusStop => ({
  id: `luas:${code}`,
  code: `Luas ${line} line`,
  name,
  lat,
  lon,
  routes: [],
  luas: line,
});

/** Luas stops by name; "luas", "red" and "green" narrow it rather than having to be in the name. */
export function searchLuas(query: string, limit: number): BusStop[] {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return STOPS.filter(([, name, line]) => {
    const n = `${fold(name)} luas ${line.toLowerCase()} line`;
    return words.every((w) => n.split(/[\s-]+/).some((part) => part.startsWith(w)));
  })
    .sort((a, b) => Number(fold(b[1]).startsWith(words[0])) - Number(fold(a[1]).startsWith(words[0])))
    .slice(0, limit)
    .map(toStop);
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  isArray: (name) => name === 'direction' || name === 'tram',
});
type Forecast = {
  stopInfo?: {
    message?: string;
    direction?: { name: string; tram?: { dueMins: string; destination: string }[] }[];
  };
};

const cache = new Map<string, { at: number; board: Promise<StopBoard> }>();

/** The next trams from a stop, both directions, soonest first. Null for an unknown stop. */
export async function luasBoard(id: string): Promise<StopBoard | null> {
  const found = STOPS.find((s) => `luas:${s[0]}` === id);
  if (!found) return null;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < FRESH) return hit.board;
  const board = load(toStop(found), found[0]);
  cache.set(id, { at: Date.now(), board });
  board.catch(() => cache.delete(id));
  return board;
}

async function load(stop: BusStop, code: string): Promise<StopBoard> {
  const res = await fetch(`${BASE}?action=forecast&stop=${code}&encrypt=false`, {
    signal: AbortSignal.timeout(8_000),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Luas forecasts returned ${res.status}`);
  const info = (parser.parse(await res.text()) as Forecast).stopInfo;
  if (!info) throw new Error('Luas forecasts sent no stop');
  const now = Date.now();
  const departures: StopDeparture[] = [];
  for (const d of info.direction ?? []) {
    for (const t of d.tram ?? []) {
      // "DUE", a number of minutes, or blank with "No trams forecast".
      const mins = /^due$/i.test(t.dueMins) ? 0 : Number(t.dueMins || NaN);
      if (!Number.isFinite(mins)) continue;
      const at = now + mins * 60_000;
      departures.push({ route: stop.luas!, to: t.destination, luas: true, direction: d.name, scheduled: at, expected: at });
    }
  }
  departures.sort((a, b) => a.scheduled - b.scheduled);
  const message = String(info.message ?? '').trim();
  return {
    stop,
    departures,
    live: true,
    updated: new Date(now).toISOString(),
    // Worth showing only when something's wrong.
    message: message && !/operating normally/i.test(message) ? message : undefined,
  };
}
