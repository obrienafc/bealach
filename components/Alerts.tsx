'use client';

import { Ban, CalendarDays, ChevronDown, Info, TriangleAlert } from 'lucide-react';
import type { ServiceAlert } from '@/lib/journeys';
import { useJson } from './useJson';

const EVERY = 10 * 60_000;

/** Icon and spoken label; the colours are in globals.css under .alert[data-kind]. */
const KINDS: Record<ServiceAlert['kind'], { Icon: typeof Info; label: string }> = {
  closed: { Icon: Ban, label: 'Closure' },
  changed: { Icon: TriangleAlert, label: 'Service change' },
  holiday: { Icon: CalendarDays, label: 'Holiday times' },
  info: { Icon: Info, label: 'Notice' },
};

/** Planned changes that `match` picks out: a line each, opening to the operator's full notice. */
export function Alerts({ match, first }: { match: (a: ServiceAlert) => boolean; first?: (a: ServiceAlert) => boolean }) {
  const { data } = useJson<{ alerts: ServiceAlert[] }>('/api/alerts', EVERY);
  const list = data?.alerts.filter(match) ?? [];
  if (!list.length) return null;
  if (first) list.sort((a, b) => Number(first(b)) - Number(first(a)));
  return (
    <section className="alerts" aria-label="Service changes">
      {list.map((a) => {
        const { Icon, label } = KINDS[a.kind];
        return (
          <details key={a.id} className="alert" name="alerts" data-kind={a.kind}>
            <summary>
              <span className="alert-icon">
                <Icon size={16} strokeWidth={2} aria-hidden />
              </span>
              <span className="alert-title">
                <span className="visually-hidden">{label}: </span>
                {a.title}
              </span>
              <ChevronDown className="alert-chevron" size={16} strokeWidth={2} aria-hidden />
            </summary>
            <div className="alert-text">
              {a.summary && (
                <>
                  <p className="alert-summary">{a.summary}</p>
                  <p className="alert-by">Summarised by AI. The full notice:</p>
                </>
              )}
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
        );
      })}
    </section>
  );
}
