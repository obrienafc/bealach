'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import stationsJson from '@/data/stations.json';
import type { CommuteSummary } from '@/lib/insights';
import type { BusStop, RouteReliability, Station } from '@/lib/journeys';
import { useJson } from './useJson';

const NAMES = new Map((stationsJson as unknown as Station[]).map((s) => [s[0], s[1]]));
type Commute = { a: string; b: string; morning: boolean };

function read<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
const usual = (m: number) => (m > 0 ? `${m} min late` : m < 0 ? `${-m} min early` : 'on time');
const shortDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The last week on each saved commute and bus stop. Both lists stay on the device. */
export function Report() {
  const [saved, setSaved] = useState<{ commutes: Commute[]; stops: BusStop[] } | null>(null);
  useEffect(() => {
    setSaved({
      commutes: read<Commute>('bealach:commutes').filter((c) => NAMES.has(c?.a) && NAMES.has(c?.b)),
      // Trams have no recorded history.
      stops: read<BusStop>('bealach:saved-stops').filter((s) => typeof s?.id === 'string' && !s.luas),
    });
  }, []);

  if (!saved) return null;
  if (!saved.commutes.length && !saved.stops.length)
    return (
      <div className="state">
        <p>Nothing saved yet.</p>
        <p className="muted">Save a journey on the Trains tab, or a stop on the Stops tab, and its last week shows up here.</p>
        <Link className="button" href="/">
          Plan a journey
        </Link>
      </div>
    );

  return (
    <>
      {saved.commutes.map((c) => {
        // `morning` says which way it was saved.
        const [out, back] = c.morning ? [c.a, c.b] : [c.b, c.a];
        return (
          <section className="report" key={`${c.a}-${c.b}`} aria-label={`${NAMES.get(out)} and ${NAMES.get(back)}`}>
            <Leg from={out} to={back} when="morning" />
            <Leg from={back} to={out} when="evening" />
          </section>
        );
      })}
      {saved.stops.map((s) => (
        <Stop key={s.id} stop={s} />
      ))}
      <section className="notes">
        <p>
          On time means within 5 minutes at your station. Weekday trains only. Saved journeys and stops stay on this device.
        </p>
      </section>
    </>
  );
}

function Leg({ from, to, when }: { from: string; to: string; when: 'morning' | 'evening' }) {
  const { data: r, error } = useJson<CommuteSummary>(`/api/report?from=${from}&to=${to}&when=${when}`);
  // Two or more runs, so one bad day doesn't pick the "best" train.
  const best = r?.trains.filter((t) => t.runs >= 2 && t.onTime / t.runs >= 0.75).sort((a, b) => b.onTime / b.runs - a.onTime / a.runs || a.usual - b.usual)[0];
  return (
    <div className="report-leg">
      <h2>
        {NAMES.get(from)} to {NAMES.get(to)}
      </h2>
      <p className="muted">
        {when === 'morning' ? 'Mornings' : 'Evenings'}
        {r ? `, ${r.window}` : ''}
      </p>
      {error ? (
        <p className="muted">{error}</p>
      ) : !r ? (
        <p className="muted">Looking back over the week…</p>
      ) : r.runs === 0 ? (
        <p>No recorded arrivals on this journey in the last 7 days.</p>
      ) : (
        <>
          <p className="figure">
            <strong>
              {r.onTime} of {r.runs}
            </strong>
            <span className="muted">
              trains on time over {r.days} {r.days === 1 ? 'day' : 'days'}. Usually {usual(r.usual)}
              {r.missing ? `. ${r.missing} more had no arrival recorded` : ''}
            </span>
          </p>
          {r.worst && r.worst.late !== null && r.worst.late > 5 && (
            <p>
              Worst: the {r.worst.depart} on {shortDay(r.worst.date)}, {r.worst.late} min late.
              {r.worst.late >= 60 && (
                <>
                  {' '}
                  <Link href={`/refunds?from=${from}&to=${to}&date=${r.worst.date}&code=${r.worst.code}`}>You may be owed a refund</Link>
                </>
              )}
            </p>
          )}
          {best && (
            <p>
              Best bet: the {best.depart}, on time {best.onTime} of {best.runs}.
            </p>
          )}
          <details>
            <summary>Every train</summary>
            <table className="rank">
              <tbody>
                {r.trains.map((t) => (
                  <tr key={t.depart}>
                    <td>
                      <strong>{t.depart}</strong>
                    </td>
                    <td>
                      {t.onTime} of {t.runs} on time
                    </td>
                    <td className="n muted">{usual(t.usual)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </div>
  );
}

function Stop({ stop }: { stop: BusStop }) {
  const { data, error } = useJson<{ reliability?: { days: number; routes: RouteReliability[] } }>(`/api/reliability?id=${encodeURIComponent(stop.id)}`);
  const routes = data?.reliability?.routes ?? [];
  const expected = routes.reduce((n, r) => n + r.expected, 0);
  const ghosts = expected - routes.reduce((n, r) => n + r.tracked, 0);
  const worst = routes[0];
  return (
    <section className="report" aria-label={stop.name}>
      <div className="report-leg">
        <h2>{stop.name}</h2>
        <p className="muted">Stop {stop.code}</p>
        {error ? (
          <p className="muted">{error}</p>
        ) : !data ? (
          <p className="muted">Counting buses…</p>
        ) : !routes.length ? (
          <p>Not enough buses recorded at this stop yet.</p>
        ) : (
          <>
            <p className="figure">
              <strong>{ghosts}</strong>
              <span className="muted">
                likely ghost {ghosts === 1 ? 'bus' : 'buses'} of {expected.toLocaleString('en-IE')} timetabled in the last 7 days
              </span>
            </p>
            {worst.tracked < worst.expected && (
              <p>
                Worst: the {worst.route}, {worst.expected - worst.tracked} of {worst.expected} never appeared on live tracking.
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
