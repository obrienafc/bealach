'use client';

import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ArriveBy as Answer, ArriveOption } from '@/lib/journeys';
import { MODE_BY_ID, type Mode } from '@/lib/vehicles';
import { MODE_ICONS, STROKE } from './icons';
import { RowNote } from './RowNote';
import { useJson } from './useJson';

const TIME_KEY = 'bealach:arrive-by';
const EVERY = 60_000;

const dublin = (at: number) => {
  const [date, time] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Dublin', dateStyle: 'short', timeStyle: 'short' }).format(at).split(' ');
  return { date, time };
};
const dayLabel = (iso: string, k: number) =>
  k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The train to get to be at a station by a given time, going by how late each one usually is. */
export function ArriveBy({ from, to, toName, modeOf }: { from: string; to: string; toName: string; modeOf: (code: string) => Mode | undefined }) {
  const [by, setBy] = useState('09:00');
  const [date, setDate] = useState('');
  const [days, setDays] = useState<string[]>([]);
  useEffect(() => {
    let time = '09:00';
    try {
      time = localStorage.getItem(TIME_KEY) ?? time;
    } catch {}
    const now = dublin(Date.now());
    const noon = Date.parse(`${now.date}T12:00:00Z`);
    const week = Array.from({ length: 7 }, (_, k) => new Date(noon + k * 86_400_000).toISOString().slice(0, 10));
    setBy(time);
    setDays(week);
    // That time has gone today, so mean tomorrow.
    setDate(time > now.time ? week[0] : week[1]);
  }, []);

  const ready = Boolean(date && /^\d{2}:\d{2}$/.test(by));
  const { data, error, retry } = useJson<Answer>(ready ? `/api/arrive?from=${from}&to=${to}&date=${date}&by=${by}` : null, EVERY);
  const best = data?.options.find((o) => o.code === data.best);
  const others = data?.options.filter((o) => o !== best) ?? [];

  return (
    <>
      <div className="arrive-by">
        <label>
          <span className="picker-label">By</span>
          <input
            type="time"
            value={by}
            required
            onChange={(e) => {
              setBy(e.target.value);
              try {
                if (e.target.value) localStorage.setItem(TIME_KEY, e.target.value);
              } catch {}
            }}
            aria-label={`Be at ${toName} by`}
          />
        </label>
        <select value={date} onChange={(e) => setDate(e.target.value)} aria-label="Day">
          {days.map((d, k) => (
            <option key={d} value={d}>
              {dayLabel(d, k)}
            </option>
          ))}
        </select>
      </div>
      <div className="list arrive-list" aria-live="polite">
        {error && !data ? (
          <div className="state list-empty">
            <p className="muted">{error}</p>
            <button className="button" onClick={retry}>
              <RefreshCw size={16} strokeWidth={STROKE} aria-hidden /> Try again
            </button>
          </div>
        ) : !data ? (
          <p className="muted list-empty">{ready ? 'Comparing trains…' : 'Choose a time.'}</p>
        ) : !best ? (
          <p className="muted list-empty">
            {data.direct
              ? `No train is due at ${toName} in the three hours before ${by}.`
              : `No direct trains to ${toName} that day. “Arrive by” doesn’t cover journeys with a change yet.`}
          </p>
        ) : (
          <>
            <p className="list-label">{best.reliable ? 'Get this one' : 'Your best chance, but none is reliable'}</p>
            <ul>
              <Option o={best} by={by} mode={modeOf(best.code)} pick />
            </ul>
            {others.length > 0 && (
              <>
                <p className="list-label">Other trains due by {by}</p>
                <ul>
                  {others.map((o) => (
                    <Option key={`${o.code}-${o.depart}`} o={o} by={by} mode={modeOf(o.code)} />
                  ))}
                </ul>
              </>
            )}
            <p className="muted arrive-note">Based on trains recorded in the last two weeks. A past record is a guide, not a promise.</p>
          </>
        )}
      </div>
    </>
  );
}

const lateness = (late: number) => (late >= 1 ? `${late} min late` : late <= -1 ? `${-late} min early` : 'on time');

function Option({ o, by, mode, pick }: { o: ArriveOption; by: string; mode?: Mode; pick?: boolean }) {
  const m = MODE_BY_ID[mode ?? (o.dart ? 'dart' : /^A/.test(o.code) ? 'intercity' : 'commuter')];
  const Icon = MODE_ICONS[m.mode];
  const record =
    o.basis === 'live'
      ? `Running now, ${lateness(o.late ?? 0)}`
      : o.basis === 'timetable'
        ? 'No record yet, so going by the timetable'
        : o.basis === 'train'
          ? `There by ${by} on ${o.inTime === o.runs ? `all ${o.runs}` : `${o.inTime} of ${o.runs}`} recorded runs`
          : `Few records. Similar trains: ${o.inTime} of ${o.runs} would make it`;
  return (
    <li>
      <div className="row journey" data-pick={pick} style={{ '--mode': m.color } as React.CSSProperties}>
        <span className="when">
          <strong>{o.depart}</strong>
        </span>
        <span className="row-icon" aria-hidden>
          <Icon size={16} strokeWidth={STROKE} />
        </span>
        <span className="row-main">
          <span className="row-title">
            {m.label} to {o.destination}
          </span>
          <span className="muted">
            Due {o.due}
            {o.late !== null && o.basis !== 'live' && `, ${o.basis === 'similar' ? 'likely' : 'usually'} ${lateness(o.late)}`}
          </span>
          {o.left ? (
            <RowNote>May be gone: Irish Rail shows it leaving at {o.left}</RowNote>
          ) : (
            <span className={o.reliable ? 'odds' : 'odds late'}>{record}</span>
          )}
          {o.note && <RowNote>{o.note}</RowNote>}
        </span>
        <span className="arrive">
          <span>
            <span className="visually-hidden">Likely arrival </span>≈{o.expected}
          </span>
          {!o.reliable && <span className="delay late">Risky</span>}
        </span>
      </div>
    </li>
  );
}
