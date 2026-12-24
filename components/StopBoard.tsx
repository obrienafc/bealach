'use client';

import { Maximize, RefreshCw, Star } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { BusStop, StopBoard as Board, StopDeparture } from '@/lib/journeys';
import { facilities } from '@/lib/facilities';
import { MODE_BY_ID } from '@/lib/vehicles';
import { ago, delayText, inMinutes } from './format';
import { MODE_ICONS, STROKE } from './icons';
import { Alerts } from './Alerts';
import { OnBoard } from './OnBoard';

const REFRESH_EVERY = 30_000;
const STOP_KEY = 'bealach:stop';
const RECENT_KEY = 'bealach:recent-stops';
const SAVED_KEY = 'bealach:saved-stops';
const MAX_RECENT = 4;

function readStops(key: string): BusStop[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((s) => s && typeof s.id === 'string') : [];
  } catch {
    return [];
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

const clock = (ms: number) =>
  new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);

/** Polls /api/stop for one stop while the page is visible. */
function useBoard(stop: string | null) {
  const [board, setBoard] = useState<Board | null>(null);
  const [fetched, setFetched] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    clearTimeout(timer.current);
    if (!stop) return;
    try {
      const res = await fetch(`/api/stop?id=${encodeURIComponent(stop)}`);
      const body = (await res.json()) as Board | { error: string };
      if ('error' in body) throw new Error(body.error);
      setBoard(body);
      setFetched(new Date());
      setError(null);
    } catch (err) {
      setError(err instanceof TypeError ? 'You appear to be offline.' : (err as Error).message);
    } finally {
      if (document.visibilityState === 'visible') timer.current = setTimeout(load, REFRESH_EVERY);
    }
  }, [stop]);

  useEffect(() => {
    setBoard(null);
    setError(null);
    load();
    const onVisible = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  return { board, fetched, error, retry: load };
}

/** Bus and Luas stop search by name or the number on the pole, then what's coming to it. */
export function StopBoard({ now, onShowVehicle }: { now: number; onShowVehicle: (id: string) => void }) {
  const [stop, setStop] = useState<BusStop | null>(null);
  const [saved, setSaved] = useState<BusStop[]>([]);
  useEffect(() => {
    const last = readStops(STOP_KEY)[0];
    if (last) setStop(last);
    setSaved(readStops(SAVED_KEY));
  }, []);

  const choose = (s: BusStop) => {
    setStop(s);
    writeJson(STOP_KEY, [s]);
    writeJson(RECENT_KEY, [s, ...readStops(RECENT_KEY).filter((r) => r.id !== s.id)].slice(0, MAX_RECENT));
  };
  const isSaved = Boolean(stop && saved.some((s) => s.id === stop.id));
  const toggleSaved = () => {
    if (!stop) return;
    const next = isSaved ? saved.filter((s) => s.id !== stop.id) : [...saved, stop];
    setSaved(next);
    writeJson(SAVED_KEY, next);
  };

  const { board, fetched, error, retry } = useBoard(stop?.id ?? null);

  return (
    <div className="planner">
      <StopPicker value={stop} onChange={choose} />
      {saved.length > 0 && (
        <div className="commutes" role="group" aria-label="Saved stops">
          {saved.map((s) => (
            <button key={s.id} className="chip" aria-pressed={s.id === stop?.id} onClick={() => choose(s)}>
              {s.name} <span className="muted">{s.luas ? 'Luas' : s.code}</span>
            </button>
          ))}
        </div>
      )}

      {!stop ? (
        <p className="muted planner-hint">
          Type a stop’s name, or the number on the pole (it’s also on the real-time sign), to see the next buses. Luas stops work too.
        </p>
      ) : (
        <>
          <div className="results-head">
            <p className={`status ${error ? 'warn' : ''}`} aria-live="polite">
              <span className="live-dot" aria-hidden />
              {error && board && fetched
                ? `Couldn’t refresh, showing ${ago(fetched, now)}`
                : error
                  ? error
                  : board && fetched
                    ? board.live
                      ? `Live, updated ${ago(fetched, now)}`
                      : 'Timetable only: live times unavailable'
                    : stop.luas
                      ? 'Checking trams…'
                      : 'Checking buses…'}
            </p>
            <button className="save" aria-pressed={isSaved} onClick={toggleSaved}>
              <Star size={14} strokeWidth={STROKE} aria-hidden fill={isSaved ? 'currentColor' : 'none'} />
              {isSaved ? 'Saved' : 'Save'}
            </button>
          </div>
          <Alerts
            line={stop.luas}
            match={(a) =>
              stop.luas
                ? a.mode === 'luas' && (!a.line || a.line === stop.luas)
                : Boolean(
                    a.stops?.includes(stop.id) ||
                      board?.departures.some((d) => a.routes?.includes(`${d.operator}|${d.route}`)),
                  )
            }
          />
          {board?.message && <p className="stop-message">{board.message}</p>}
          <div className="list">
            {error && !board ? (
              <div className="state list-empty">
                <button className="button" onClick={retry}>
                  <RefreshCw size={16} strokeWidth={STROKE} aria-hidden /> Try again
                </button>
              </div>
            ) : !board ? (
              <p className="muted list-empty">{stop.luas ? 'Finding trams…' : 'Finding buses…'}</p>
            ) : board.departures.length === 0 ? (
              <p className="muted list-empty">{stop.luas ? 'No trams forecast right now.' : 'No buses from this stop in the next 2 hours.'}</p>
            ) : (
              <ul aria-label={stop.luas ? `Next trams from ${board.stop.name}` : `Next buses from ${board.stop.name}, stop ${board.stop.code}`}>
                {board.departures.map((d) =>
                  d.luas ? (
                    <TramRow key={`${d.direction}-${d.scheduled}-${d.to}`} d={d} now={now} />
                  ) : (
                    <DepartureRow key={`${d.route}-${d.scheduled}-${d.to}`} d={d} now={now} onShow={onShowVehicle} />
                  ),
                )}
              </ul>
            )}
            {stop.luas && board && (
              <div className="stop-foot">
                <OnBoard list={facilities({ mode: 'luas', title: '' })} />
              </div>
            )}
            {board?.reliability && <Reliability r={board.reliability} />}
            {board && (
              <Link className="station-more stop-foot" href={`/board?stop=${encodeURIComponent(board.stop.id)}`}>
                <Maximize size={12} strokeWidth={STROKE} aria-hidden /> Full-screen board
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** Of each route's timetabled buses at this stop lately, how many showed up on live tracking. */
function Reliability({ r }: { r: NonNullable<Board['reliability']> }) {
  const since = new Date(r.since);
  const recent = Date.now() - since.getTime() < r.days * 86_400_000;
  const period = recent
    ? `since ${new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(since)}`
    : `in the last ${r.days} days`;
  return (
    <section className="ghosts" aria-labelledby="ghosts-title">
      <p className="list-label" id="ghosts-title">
        Buses that showed up
      </p>
      <p className="muted ghosts-note">
        Timetabled buses at this stop that appeared on live tracking, {period}. The rest are likely ghost buses.
      </p>
      <ul>
        {r.routes.slice(0, 8).map((x) => {
          const share = Math.round((100 * x.tracked) / x.expected);
          return (
            <li key={x.route} className={share < 85 ? 'poor' : undefined}>
              <span className="ghosts-route">{x.route}</span>
              <span className="ghosts-bar" aria-hidden>
                <span style={{ width: `${share}%` }} />
              </span>
              <span className="ghosts-share">
                {share}%<span className="visually-hidden"> of {x.expected} buses</span>
              </span>
              <span className="muted ghosts-count" aria-hidden>
                {x.tracked}/{x.expected}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Luas forecasts give minutes only, so those lead. */
function TramRow({ d, now }: { d: StopDeparture; now: number }) {
  const m = MODE_BY_ID.luas;
  const Icon = MODE_ICONS.luas;
  const mins = Math.max(0, Math.round((d.scheduled - now) / 60_000));
  return (
    <li>
      <div className="row journey" style={{ '--mode': m.color } as React.CSSProperties}>
        <span className="when">
          <strong>{mins < 1 ? 'Due' : `${mins} min`}</strong>
        </span>
        <span className="row-icon" aria-hidden>
          <Icon size={16} strokeWidth={STROKE} />
        </span>
        <span className="row-main">
          <span className="row-title">{d.to}</span>
          <span className="muted">{d.route} line</span>
        </span>
        <span className="delay stop-status">{d.direction}</span>
      </div>
    </li>
  );
}

function DepartureRow({ d, now, onShow }: { d: StopDeparture; now: number; onShow: (id: string) => void }) {
  const m = MODE_BY_ID.bus;
  const Icon = MODE_ICONS.bus;
  const at = d.expected ?? d.scheduled;
  const late = d.expected === undefined ? undefined : Math.round((d.expected - d.scheduled) / 60_000);
  const ghost = !d.cancelled && d.tracking === 'missing';
  const status = d.cancelled ? 'Cancelled' : ghost ? 'Not tracking' : late === undefined ? 'Scheduled' : delayText(late);
  const content = (
    <>
      <span className="when">
        <strong>{d.cancelled ? <s>{clock(d.scheduled)}</s> : clock(at)}</strong>
        <span className="muted">{d.cancelled ? '' : inMinutes(Math.round((at - now) / 60_000))}</span>
      </span>
      <span className="row-icon" aria-hidden>
        <Icon size={16} strokeWidth={STROKE} />
      </span>
      <span className="row-main">
        <span className="row-title">
          {d.route} to {d.to}
        </span>
        {d.operator && <span className="muted">{d.operator}</span>}
      </span>
      <span
        className={`delay stop-status ${d.cancelled || ghost || (late ?? 0) >= 5 ? 'late' : ''}`}
        title={ghost ? 'This bus should be on its way, but no bus is reporting for it. It may not run.' : undefined}
      >
        {status}
      </span>
    </>
  );
  return (
    <li>
      {d.vehicle && !d.cancelled ? (
        <button
          className="row journey"
          onClick={() => onShow(d.vehicle!)}
          style={{ '--mode': m.color } as React.CSSProperties}
          aria-label={`${clock(at)} ${d.route} to ${d.to}, ${status}. Show on map.`}
        >
          {content}
        </button>
      ) : (
        <div className="row journey" style={{ '--mode': m.color } as React.CSSProperties}>
          {content}
        </div>
      )}
    </li>
  );
}

/** A combobox that searches stops on the server by name or number. */
function StopPicker({ value, onChange }: { value: BusStop | null; onChange: (s: BusStop) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [found, setFound] = useState<BusStop[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const q = typing?.trim();
    if (!q) return setFound([]);
    const controller = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/stops?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        .then((r) => r.json())
        .then((list) => Array.isArray(list) && setFound(list))
        .catch(() => {});
    }, 150);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [typing]);

  const options = typing?.trim() ? found : browsing ? readStops(RECENT_KEY).filter((s) => s.id !== value?.id) : [];
  const open = options.length > 0;

  const choose = (s: BusStop) => {
    onChange(s);
    setTyping(null);
    setBrowsing(false);
    input.current?.blur();
  };

  return (
    <div className="picker">
      <label className="picker-label" htmlFor={`${id}-input`}>
        Stop
      </label>
      <input
        ref={input}
        id={`${id}-input`}
        className="picker-input"
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="go"
        placeholder="Name or stop number"
        value={typing ?? (value ? `${value.name} · ${value.code}` : '')}
        onFocus={(e) => {
          e.target.select();
          setBrowsing(true);
          setActive(0);
        }}
        onChange={(e) => {
          setTyping(e.target.value);
          setActive(0);
        }}
        onBlur={() =>
          setTimeout(() => {
            setTyping(null);
            setBrowsing(false);
          }, 150)
        }
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && open) {
            e.preventDefault();
            setActive((a) => (a + 1) % options.length);
          } else if (e.key === 'ArrowUp' && open) {
            e.preventDefault();
            setActive((a) => (a - 1 + options.length) % options.length);
          } else if (e.key === 'Enter' && open) {
            e.preventDefault();
            choose(options[Math.min(active, options.length - 1)]);
          } else if (e.key === 'Escape') {
            setTyping(null);
            setBrowsing(false);
          }
        }}
      />
      {open && (
        <ul className="picker-list" id={`${id}-list`} role="listbox" aria-label="Stops">
          {options.map((s, i) => (
            <li
              key={s.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(s);
              }}
              onMouseEnter={() => setActive(i)}
            >
              {s.name} <span className="muted">· {s.code}</span>
              {s.routes.length > 0 && (
                <span className="stop-routes">
                  {s.routes.slice(0, 8).join(' ')}
                  {s.routes.length > 8 ? ' …' : ''}
                </span>
              )}
              {!typing?.trim() && <span className="picker-tag">Recent</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
