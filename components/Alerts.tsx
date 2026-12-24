'use client';

import type { ServiceAlert } from '@/lib/journeys';
import { useJson } from './useJson';

const EVERY = 10 * 60_000;

/** Planned changes that `match` picks out: a line each, opening to the operator's full notice. */
export function Alerts({ match, first }: { match: (a: ServiceAlert) => boolean; first?: (a: ServiceAlert) => boolean }) {
  const { data } = useJson<{ alerts: ServiceAlert[] }>('/api/alerts', EVERY);
  const list = data?.alerts.filter(match) ?? [];
  if (!list.length) return null;
  if (first) list.sort((a, b) => Number(first(b)) - Number(first(a)));
  return (
    <section className="alerts" aria-label="Service changes">
      {list.map((a) => (
        <details key={a.id} className="alert" name="alerts">
          <summary>{a.title}</summary>
          <div className="alert-text">
            {a.text.split('\n').map((line, i) => (
              <p key={i}>{line}</p>
            ))}
            {a.source && (
              <p>
                From{' '}
                <a href={a.source.url} target="_blank" rel="noreferrer">
                  {a.source.label}
                </a>
              </p>
            )}
          </div>
        </details>
      ))}
    </section>
  );
}
