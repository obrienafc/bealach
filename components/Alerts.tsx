'use client';

import { Ban, CalendarDays, ChevronDown, Info, TriangleAlert } from 'lucide-react';
import type { ServiceAlert } from '@/lib/journeys';
import { lead } from '@/lib/lead';
import { useJson } from './useJson';

const EVERY = 10 * 60_000;

/** Icon and spoken label; the colours are in globals.css under .alert[data-kind]. */
const KINDS: Record<ServiceAlert['kind'], { Icon: typeof Info; label: string }> = {
  closed: { Icon: Ban, label: 'Closure' },
  changed: { Icon: TriangleAlert, label: 'Service change' },
  holiday: { Icon: CalendarDays, label: 'Holiday times' },
  info: { Icon: Info, label: 'Notice' },
};

/** Planned changes that `match` picks out: a line each, opening to a short version with the operator's full notice a tap further. */
export function Alerts({
  match,
  first,
  line,
}: {
  match: (a: ServiceAlert) => boolean;
  first?: (a: ServiceAlert) => boolean;
  /** At a Luas stop, its line, to show only that line's hours. */
  line?: 'Red' | 'Green';
}) {
  const { data } = useJson<{ alerts: ServiceAlert[] }>('/api/alerts', EVERY);
  const list = data?.alerts.filter(match) ?? [];
  if (!list.length) return null;
  if (first) list.sort((a, b) => Number(first(b)) - Number(first(a)));
  return (
    <section className="alerts" aria-label="Service changes">
      {list.map((a) => {
        const { Icon, label } = KINDS[a.kind];
        const brief = line && a.briefs?.[line];
        const short = brief ? null : (a.summary ?? lead(a.text));
        const full = a.text.split('\n').map((line, i) => <p key={i}>{line}</p>);
        return (
          <details key={a.id} className="alert" name="alerts" data-kind={a.kind}>
            <summary>
              <span className="alert-icon">
                <Icon size={16} strokeWidth={2} aria-hidden />
              </span>
              <span className="alert-title">
                <span className="visually-hidden">{label}: </span>
                {brief ? brief.title : a.title}
              </span>
              <ChevronDown className="alert-chevron" size={16} strokeWidth={2} aria-hidden />
            </summary>
            <div className="alert-text">
              {brief ? (
                <>
                  {brief.intro && <p>{brief.intro}</p>}
                  <LuasTimes heading="Inbound" rows={brief.inbound} />
                  <LuasTimes heading="Outbound" rows={brief.outbound} />
                  {brief.next && <p>{brief.next}</p>}
                  <details className="alert-full">
                    <summary>Full notice, both lines</summary>
                    {full}
                  </details>
                </>
              ) : short ? (
                <>
                  <p className="alert-summary">{short}</p>
                  {a.summary && <p className="alert-by">Summarised by AI. Check the full notice before relying on it.</p>}
                  <details className="alert-full">
                    <summary>Full notice</summary>
                    {full}
                  </details>
                </>
              ) : (
                full
              )}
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

/** One direction's trams from each end of a Luas line. */
function LuasTimes({ heading, rows }: { heading: string; rows: [label: string, times: string][] }) {
  if (!rows.length) return null;
  return (
    <div>
      <p className="alert-direction">{heading}</p>
      <dl className="alert-times">
        {rows.map(([label, times]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{times}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
