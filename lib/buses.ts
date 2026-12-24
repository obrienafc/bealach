import 'server-only';
import routesJson from '@/data/routes.json';
import { ntaFeed } from './nta';
import type { Feed, Vehicle } from './vehicles';

// NTA's GTFS-Realtime vehicle positions: Dublin Bus, Bus Éireann, Go-Ahead
// and others. Luas isn't in this feed; see lib/luas.ts for its stop times. Needs a free key from
// developer.nationaltransport.ie.

// Built by scripts/update-routes.mjs; `to` is the usual destination per direction.
type Route = { name: string; long: string; operator: string; type: number; to: (string | null)[] };
// NTA has changed its route ID format before ("03C 120 e a" became
// "03C_120_e_a" in late 2026, and every bus showed as unknown until the
// snapshot was rebuilt), so IDs are compared with spaces and underscores folded.
const routeKey = (id: string) => id.trim().replace(/[\s_]+/g, '_').toLowerCase();
const ROUTES = new Map(
  Object.entries(routesJson as unknown as Record<string, Route>).map(([id, r]) => [routeKey(id), r]),
);

// About 1% of vehicles stop reporting without leaving the feed (parked or out
// of service). Past this age, a position is more likely wrong than late.
const MAX_AGE_S = 600;

/** Route name, long name and operator from the timetable snapshot, by realtime or static route ID. */
export function routeInfo(id: string) {
  const r = ROUTES.get(routeKey(id));
  return r ? { name: r.name, long: r.long, operator: r.operator.replace(/^Bus Átha Cliath – /, '') } : undefined;
}
export { routeKey };

export const busesEnabled = () => Boolean(process.env.NTA_API_KEY);

// GTFS-Realtime as JSON. Field names follow the protobuf (snake_case), but
// some converters emit camelCase, so read either.
type Entity = {
  id: string;
  vehicle?: {
    trip?: { route_id?: string; routeId?: string; direction_id?: number; directionId?: number };
    position?: { latitude: number; longitude: number };
    vehicle?: { id?: string; label?: string };
    /** Seconds since the epoch, as a string or number. */
    timestamp?: string | number;
  };
};

/** `now` is the feed's own timestamp in seconds, so clock skew doesn't matter. */
export function toVehicle(e: Entity, now?: number): Vehicle | null {
  const v = e.vehicle;
  const lat = Number(v?.position?.latitude);
  const lon = Number(v?.position?.longitude);
  if (!v || !lat || !lon) return null;
  const seen = Number(v.timestamp) || undefined;
  if (now && seen && now - seen > MAX_AGE_S) return null;

  const routeId = v.trip?.route_id ?? v.trip?.routeId;
  const route = routeId ? ROUTES.get(routeKey(routeId)) : undefined;
  // Trains come from Irish Rail's own feed, which has delays and next stops.
  if (route?.type === 2) return null;

  const direction = Number(v.trip?.direction_id ?? v.trip?.directionId ?? 0) === 1 ? 1 : 0;
  const to = route?.to[direction] ?? undefined;
  return {
    id: `bus:${v.vehicle?.id ?? e.id}`,
    mode: route?.type === 0 ? 'luas' : 'bus',
    lat,
    lon,
    // Buses with no trip are usually out of service or between runs.
    label: route?.name ?? (routeId ? routeId.split(/[\s_]/)[1] ?? '?' : '–'),
    title: route?.long ?? (routeId ? 'Route details unavailable' : 'Not in service'),
    to,
    operator: route?.operator.replace(/^Bus Átha Cliath – /, '').replace(/^LUAS$/, 'Luas'),
    seen: seen ? seen * 1000 : undefined,
  };
}

export async function fetchBuses(): Promise<Feed> {
  if (!busesEnabled()) return { vehicles: [], updated: new Date().toISOString() };
  const { data, at } = await ntaFeed<{ header?: { timestamp?: string | number }; entity?: Entity[] }>('Vehicles');
  const now = Number(data.header?.timestamp) || at / 1000;
  return {
    vehicles: (data.entity ?? []).map((e) => toVehicle(e, now)).filter((v): v is Vehicle => v !== null),
    updated: new Date(at).toISOString(),
  };
}
