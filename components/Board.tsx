'use client';

import { Maximize, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { StationBoard, StopBoard } from '@/lib/journeys';
import { delayText } from './format';
import { STROKE } from './icons';
import { useJson } from './useJson';

const REFRESH = 30_000;
const ROWS = 10;
const TIME = new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

type Line = { key: string; time: string; route?: string; to: string; note: string; bad: boolean };

/** A full-screen departure board for a TV or a spare tablet: /board?station=CNLLY or /board?stop=1358. */
export function Board() {
  const [target, setTarget] = useState<{ kind: 'station' | 'stop'; id: string } | null | undefined>(undefined);
  const [now, setNow] = useState<number | null>(null);
  const [full, setFull] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const [station, stop] = [p.get('station'), p.get('stop')];
    setTarget(station ? { kind: 'station', id: station.toUpperCase() } : stop ? { kind: 'stop', id: stop } : null);
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    const onFull = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFull);
    return () => {
      clearInterval(id);
      document.removeEventListener('fullscreenchange', onFull);
    };
  }, []);

  // Keep the screen on. The browser drops the lock when the tab is hidden.
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    const hold = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock?.request('screen').then(
        (l) => (lock = l),
        () => {},
      );
    };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      document.removeEventListener('visibilitychange', hold);
      lock?.release().catch(() => {});
    };
  }, []);

  const url = !target ? null : target.kind === 'station' ? `/api/station?code=${encodeURIComponent(target.id)}` : `/api/stop?id=${encodeURIComponent(target.id)}`;
  const { data, error, at } = useJson<StationBoard | StopBoard>(url, REFRESH);

  if (target === undefined) return null;
  if (target === null)
    return (
      <main className="board">
        <p className="board-empty">
          Open a station or stop in <Link href="/">Bealach</Link> and choose “Full-screen board”.
        </p>
      </main>
    );

  const { name, sub, lines, message } = data ? toLines(data, now ?? Date.now()) : { name: '', sub: '', lines: [], message: undefined };
  return (
    <main className="board">
      <header>
        <div>
          <h1>{name || ' '}</h1>
          <p className="muted">{sub}</p>
        </div>
        <p className="board-clock" suppressHydrationWarning>
          {now ? TIME.format(now) : ''}
        </p>
      </header>
      {message && <p className="board-message">{message}</p>}
      {lines.length ? (
        <ol>
          {lines.slice(0, ROWS).map((l) => (
            <li key={l.key}>
              <span className="board-time">{l.time}</span>
              <span className="board-to">
                {l.route && <strong>{l.route} </strong>}
                {l.to}
              </span>
              <span className={l.bad ? 'board-note late' : 'board-note'}>{l.note}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="board-empty">{data ? 'Nothing due soon.' : (error ?? 'Loading…')}</p>
      )}
      <footer>
        <span className="wordmark">
          bealach<span aria-hidden>.</span>
        </span>
        <span className="muted">{error && at ? `Couldn’t refresh. Times are from ${TIME.format(at)}` : at ? `Updated ${TIME.format(at)}` : ''}</span>
        <span className="board-actions">
          {!full && document.fullscreenEnabled && (
            <button className="icon-button" onClick={() => document.documentElement.requestFullscreen().catch(() => {})} aria-label="Full screen" title="Full screen">
              <Maximize size={16} strokeWidth={STROKE} aria-hidden />
            </button>
          )}
          {!full && (
            <Link className="icon-button" href="/" aria-label="Close the board" title="Close">
              <X size={16} strokeWidth={STROKE} aria-hidden />
            </Link>
          )}
        </span>
      </footer>
    </main>
  );
}

function toLines(b: StationBoard | StopBoard, now: number): { name: string; sub: string; lines: Line[]; message?: string } {
  if ('station' in b) {
    return {
      name: b.station.name,
      sub: 'Trains',
      lines: b.trains
        .filter((t) => !t.terminates)
        .map((t) => ({
          key: t.code,
          time: t.expected || t.scheduled,
          to: t.destination,
          note: t.gone ? 'May be gone' : t.late >= 1 ? `${t.late} min late` : t.note ? 'Diverted' : 'On time',
          bad: Boolean(t.gone || t.note || t.late >= 5),
        })),
    };
  }
  return {
    name: b.stop.name,
    sub: b.stop.luas ? b.stop.code : `Stop ${b.stop.code}`,
    message: b.message,
    lines: b.departures
      .filter((d) => (d.expected ?? d.scheduled) > now - 60_000)
      .map((d) => {
        const at = d.expected ?? d.scheduled;
        const mins = Math.max(0, Math.round((at - now) / 60_000));
        const ghost = d.tracking === 'missing';
        const late = Math.round((at - d.scheduled) / 60_000);
        return {
          key: `${d.route}-${d.to}-${d.scheduled}`,
          time: mins < 1 ? 'Due' : mins < 60 ? `${mins} min` : TIME.format(at),
          route: d.luas ? undefined : d.route,
          to: d.to,
          note: d.cancelled ? 'Cancelled' : ghost ? 'Not tracking' : d.luas ? (d.direction ?? '') : d.expected === undefined ? 'Scheduled' : (delayText(late) ?? ''),
          bad: Boolean(d.cancelled || ghost || late >= 5),
        };
      }),
  };
}
