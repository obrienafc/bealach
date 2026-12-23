import 'server-only';

const dublinOffset = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', timeZoneName: 'longOffset' });

/** Epoch ms of a service day's "midnight": GTFS times count from noon minus 12 hours, local time. */
export function serviceDayStart(yyyymmdd: string) {
  const noon = Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8), 12);
  const name = dublinOffset.formatToParts(noon).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const [, sign, h, m] = /GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(name) ?? [];
  const offset = sign ? (sign === '-' ? -1 : 1) * (Number(h) * 60 + Number(m)) * 60_000 : 0;
  return noon - offset - 12 * 3600_000;
}

export function previousDay(yyyymmdd: string) {
  const d = new Date(Date.UTC(+yyyymmdd.slice(0, 4), +yyyymmdd.slice(4, 6) - 1, +yyyymmdd.slice(6, 8) - 1));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}
