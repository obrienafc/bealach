'use client';

import { useEffect, useState } from 'react';
import type { Notice, Notices } from '@/lib/journeys';
import { MODE_BY_ID } from '@/lib/vehicles';

const EVERY = 60_000;
/** Trains due at your station later than this aren't worth a notice yet. */
const HORIZON_MINS = 120;
const MAX_SHOWN = 4;

function useNotices() {
  const [data, setData] = useState<Notices | null>(null);
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const res = await fetch('/api/notices');
        const body = (await res.json()) as Notices | { error: string };
        if (!stop && !('error' in body)) setData(body);
      } catch {}
      if (!stop) timer = setTimeout(load, EVERY);
    }
    load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);
  return data;
}

const dublinMinutes = () => {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date())
    .split(':')
    .map(Number);
  return h * 60 + m;
};

/**
 * Delays now. With a trip chosen, only late trains still due at either station
 * in the next two hours (and line-wide delays on those trains' lines); without
 * one, everything running late across the network.
 */
export function ServiceNotices({
  stations,
  names,
  onShowTrain,
}: {
  stations: string[];
  names: Map<string, string>;
  onShowTrain: (code: string) => void;
}) {
  const data = useNotices();
  if (!data) return null;
  const now = dublinMinutes();
  // With a trip: late trains that still call at From and then To, your way,
  // within the next two hours.
  const [from, to] = stations;
  const affects = (n: Notice) => {
    if (n.kind !== 'late') return false;
    const a = n.ahead[from];
    const b = n.ahead[to];
    return a !== undefined && b !== undefined && b > a && a + n.late >= now - 2 && a + n.late <= now + HORIZON_MINS;
  };
  const late = stations.length === 2 ? data.notices.filter(affects) : data.notices.filter((n) => n.kind === 'late');
  const modes = new Set(late.map((n) => n.mode));
  const trip = stations.length === 2;
  const lines = data.notices.filter((n) => n.kind === 'line' && (!trip || modes.has(n.mode)));
  if (!late.length && !lines.length) return null;

  const summary = trip
    ? [lines.map((n) => n.title).join(', '), late.length ? `${late.length} ${late.length === 1 ? "train" : "trains"} on your trip running late` : '']
        .filter(Boolean)
        .join(' · ')
    : 'Running late now';
  return (
    // Folded away with a trip chosen, so the journeys stay at the top.
    <details className="notices" open={!trip || undefined} key={trip ? 'trip' : 'all'}>
      <summary className="list-label notices-summary">{summary}</summary>
      <ul>
        {lines.map((n) => n.kind === 'line' && (
          <li key={`line-${n.mode}`} className="notice" style={{ '--mode': MODE_BY_ID[n.mode].color } as React.CSSProperties}>
            <span className="notice-title">{n.title}</span>
            <span className="notice-text">{n.text}</span>
          </li>
        ))}
        {late.slice(0, MAX_SHOWN).map((n) => n.kind === 'late' && (
          <li key={n.code} className="notice" style={{ '--mode': MODE_BY_ID[n.mode].color } as React.CSSProperties}>
            <button className="notice-button" onClick={() => onShowTrain(n.code)}>
              <span className="notice-title">
                {n.title} <span className="notice-late">+{n.late} min</span>
              </span>
              <span className="notice-text">
                {MODE_BY_ID[n.mode].label} {n.code}
                {n.at ? ` · ${n.at}` : ''}
                {trip ? dueText(n, stations, names) : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {late.length > MAX_SHOWN && <p className="muted notice-more">And {late.length - MAX_SHOWN} more.</p>}
    </details>
  );
}

function dueText(n: Extract<Notice, { kind: 'late' }>, stations: string[], names: Map<string, string>) {
  const s = stations.find((x) => n.ahead[x] !== undefined);
  if (!s) return '';
  const t = n.ahead[s] + n.late;
  const hm = `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  return ` · ≈${hm} at ${names.get(s) ?? s}`;
}
