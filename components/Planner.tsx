'use client';

import { ArrowUpDown, Clock, Flag, Split, LocateFixed, RefreshCw, Star } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import stationsJson from '@/data/stations.json';
import type { Itinerary, Journey, Plan, Station } from '@/lib/journeys';
import { MODE_BY_ID, type Mode } from '@/lib/vehicles';
import { Alerts } from './Alerts';
import { ArriveBy } from './ArriveBy';
import { ago, delayText, inMinutes } from './format';
import { MODE_ICONS, STROKE } from './icons';
import { RowNote } from './RowNote';
import { ServiceNotices } from './ServiceNotices';
import { StationPicker } from './StationPicker';

const STATIONS = stationsJson as unknown as Station[];
const BY_CODE = new Map(STATIONS.map((s) => [s[0], s]));
const NAMES = new Map(STATIONS.map((s) => [s[0], s[1]]));
const REFRESH_EVERY = 30_000;
const TRIP_KEY = 'bealach:trip';
const COMMUTES_KEY = 'bealach:commutes';

/** A saved pair. `morning` says which way it was saved: before noon, a→b is the morning direction. */
type Commute = { a: string; b: string; morning: boolean };

function readJson<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

const isMorning = () => new Date().getHours() < 12;
/** A commute in the direction you'd travel now: out in the morning, back in the evening. */
const directed = (c: Commute) => (c.morning === isMorning() ? { from: c.a, to: c.b } : { from: c.b, to: c.a });
const samePair = (c: Commute, from: string, to: string) => (c.a === from && c.b === to) || (c.a === to && c.b === from);

function nearest(lat: number, lon: number) {
  let best: Station | null = null;
  let bestD = Infinity;
  for (const s of STATIONS) {
    const d = Math.hypot(s[2] - lat, (s[3] - lon) * Math.cos((lat * Math.PI) / 180));
    if (d < bestD) (best = s), (bestD = d);
  }
  return best;
}

/** Polls /api/plan for a pair while the page is visible. */
function usePlan(from: string | null, to: string | null) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [fetched, setFetched] = useState<Date | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inFlight = useRef<AbortController>(undefined);

  const load = useCallback(async () => {
    clearTimeout(timer.current);
    inFlight.current?.abort();
    if (!from || !to || from === to) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setLoading(true);
    try {
      const res = await fetch(`/api/plan?from=${from}&to=${to}`, { signal: controller.signal });
      const body = (await res.json()) as Plan | { error: string };
      if ('error' in body) throw new Error(body.error);
      setPlan(body);
      setFetched(new Date());
      setError(null);
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof TypeError ? 'You appear to be offline.' : (err as Error).message);
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        if (document.visibilityState === 'visible') timer.current = setTimeout(load, REFRESH_EVERY);
      }
    }
  }, [from, to]);

  useEffect(() => {
    setPlan((p) => (p && p.from === from && p.to === to ? p : null));
    setError(null);
    load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') load();
      else clearTimeout(timer.current);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(timer.current);
      inFlight.current?.abort();
    };
  }, [load, from, to]);

  const current = plan && plan.from === from && plan.to === to ? plan : null;
  return { plan: current, fetched, loading, error, retry: load };
}

export function Planner({
  now,
  modeOf,
  onShowTrain,
}: {
  now: number;
  /** The mode of a train on the live map, when it's there. */
  modeOf: (code: string) => Mode | undefined;
  onShowTrain: (code: string) => void;
}) {
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [commutes, setCommutes] = useState<Commute[]>([]);
  const [when, setWhen] = useState<'now' | 'by'>('now');
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const ready = useRef(false);

  // Declared before the loader below, so on first render it runs (and skips)
  // before anything is loaded, rather than wiping the link's stations.
  useEffect(() => {
    if (!ready.current) return;
    writeJson(TRIP_KEY, { from, to });
    const url = new URL(location.href);
    for (const [k, v] of [['from', from], ['to', to]] as const) {
      if (v) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    }
    history.replaceState(null, '', url);
  }, [from, to]);

  // Start from the link, else your first saved commute (the right way round
  // for the time of day), else the last trip you looked at.
  useEffect(() => {
    const saved = readJson<Commute[]>(COMMUTES_KEY, []).filter((c) => BY_CODE.has(c.a) && BY_CODE.has(c.b));
    setCommutes(saved);
    const p = new URLSearchParams(location.search);
    const linked = { from: p.get('from')?.toUpperCase(), to: p.get('to')?.toUpperCase() };
    const last = readJson<{ from?: string; to?: string }>(TRIP_KEY, {});
    const start = linked.from || linked.to ? linked : saved[0] ? directed(saved[0]) : last;
    if (start.from && BY_CODE.has(start.from)) setFrom(start.from);
    if (start.to && BY_CODE.has(start.to)) setTo(start.to);
    ready.current = true;
  }, []);

  const { plan, fetched, loading, error, retry } = usePlan(when === 'now' ? from : null, to);
  const fromStation = from ? (BY_CODE.get(from) ?? null) : null;
  const toStation = to ? (BY_CODE.get(to) ?? null) : null;
  const saved = from && to ? commutes.find((c) => samePair(c, from, to)) : undefined;

  const toggleSaved = () => {
    if (!from || !to) return;
    const next = saved ? commutes.filter((c) => c !== saved) : [...commutes, { a: from, b: to, morning: isMorning() }];
    setCommutes(next);
    writeJson(COMMUTES_KEY, next);
  };

  const locate = () => {
    if (!('geolocation' in navigator)) {
      setLocateError('Your browser can’t share your location.');
      return;
    }
    setLocating(true);
    setLocateError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const s = nearest(pos.coords.latitude, pos.coords.longitude);
        if (s) setFrom(s[0]);
      },
      (err) => {
        setLocating(false);
        setLocateError(
          err.code === err.PERMISSION_DENIED ? 'Location is off for this site. Pick a station instead.' : 'Couldn’t find your location.',
        );
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 5 * 60_000 },
    );
  };

  return (
    <div className="planner">
      <div className="fields">
        <StationPicker
          label="From"
          stations={STATIONS}
          value={fromStation}
          onChange={setFrom}
          placeholder="Station"
          action={
            <button
              className="field-action"
              onClick={locate}
              disabled={locating}
              aria-label="Use the station nearest me"
              title="Nearest station"
            >
              <LocateFixed size={16} strokeWidth={STROKE} aria-hidden className={locating ? 'pulse' : undefined} />
            </button>
          }
        />
        <StationPicker label="To" stations={STATIONS} value={toStation} onChange={setTo} placeholder="Station" />
        <button
          className="swap"
          onClick={() => {
            setFrom(to);
            setTo(from);
          }}
          disabled={!from && !to}
          aria-label="Swap stations"
          title="Swap"
        >
          <ArrowUpDown size={16} strokeWidth={STROKE} aria-hidden />
        </button>
      </div>
      {from && to && from !== to && (
        <div className="segmented" role="radiogroup" aria-label="When">
          <button role="radio" aria-checked={when === 'now'} onClick={() => setWhen('now')}>
            <Clock size={14} strokeWidth={STROKE} aria-hidden /> Leave now
          </button>
          <button role="radio" aria-checked={when === 'by'} onClick={() => setWhen('by')}>
            <Flag size={14} strokeWidth={STROKE} aria-hidden /> Arrive by
          </button>
        </div>
      )}
      {locateError && <p className="field-error">{locateError}</p>}

      {/* With one saved journey that's already showing, the Save button says enough. */}
      {(commutes.length > 1 || (commutes.length === 1 && !saved)) && (
        <div className="commutes" role="group" aria-label="Saved journeys">
          {commutes.map((c) => {
            const d = directed(c);
            const current = from === d.from && to === d.to;
            return (
              <button
                key={`${c.a}-${c.b}`}
                className="chip"
                aria-pressed={current}
                onClick={() => {
                  // Tapping the one you're on turns it round.
                  const next = current ? { from: d.to, to: d.from } : d;
                  setFrom(next.from);
                  setTo(next.to);
                }}
              >
                <Star size={12} strokeWidth={STROKE} aria-hidden />
                {BY_CODE.get(d.from)?.[1]} → {BY_CODE.get(d.to)?.[1]}
              </button>
            );
          })}
        </div>
      )}

      {commutes.length > 0 && (
        <Link className="station-more" href="/report">
          How your commute did this week
        </Link>
      )}

      <Alerts match={(a) => a.mode === 'rail'} first={(a) => Boolean(a.stations?.some((s) => s === from || s === to))} />

      <ServiceNotices
        stations={[from, to].filter((s): s is string => Boolean(s))}
        names={NAMES}
        onShowTrain={onShowTrain}
      />

      {from && to && from !== to && when === 'by' ? (
        <ArriveBy from={from} to={to} toName={toStation?.[1] ?? to} modeOf={modeOf} />
      ) : from && to && from !== to ? (
        <Results
          plan={plan}
          fetched={fetched}
          loading={loading}
          error={error}
          retry={retry}
          now={now}
          toName={toStation?.[1] ?? to}
          saved={Boolean(saved)}
          onToggleSaved={toggleSaved}
          modeOf={modeOf}
          onShowTrain={onShowTrain}
        />
      ) : (
        <p className="muted planner-hint">
          {from && to
            ? 'Pick two different stations.'
            : 'Choose where you’re starting and where you’re going. Bealach lists the trains that actually stop there, with live arrival times.'}
        </p>
      )}
    </div>
  );
}

function Results({
  plan,
  fetched,
  loading,
  error,
  retry,
  now,
  toName,
  saved,
  onToggleSaved,
  modeOf,
  onShowTrain,
}: {
  plan: Plan | null;
  fetched: Date | null;
  loading: boolean;
  error: string | null;
  retry: () => void;
  now: number;
  toName: string;
  saved: boolean;
  onToggleSaved: () => void;
  modeOf: (code: string) => Mode | undefined;
  onShowTrain: (code: string) => void;
}) {
  const journeys = useMemo(() => plan?.journeys ?? [], [plan]);
  return (
    <>
      <div className="results-head">
        <p className={`status ${error ? 'warn' : ''}`} aria-live="polite">
          <span className="live-dot" aria-hidden />
          {error && plan && fetched
            ? `Couldn’t refresh, showing ${ago(fetched, now)}`
            : error
              ? error
              : plan && fetched
                ? `Live, updated ${ago(fetched, now)}`
                : 'Checking trains…'}
        </p>
        <button className="save" aria-pressed={saved} onClick={onToggleSaved}>
          <Star size={14} strokeWidth={STROKE} aria-hidden fill={saved ? 'currentColor' : 'none'} />
          {saved ? 'Saved' : 'Save'}
        </button>
      </div>

      <div className="list">
        {error && !plan ? (
          <div className="state list-empty">
            <button className="button" onClick={retry}>
              <RefreshCw size={16} strokeWidth={STROKE} aria-hidden /> Try again
            </button>
          </div>
        ) : !plan ? (
          <p className="muted list-empty">{loading ? 'Finding trains…' : ''}</p>
        ) : (
          <>
            {journeys.length > 0 ? (
              <ul aria-label={`Trains to ${toName}`}>
                {journeys.map((j) => (
                  <JourneyRow key={j.code} journey={j} toName={toName} mode={modeOf(j.code)} onShow={onShowTrain} />
                ))}
              </ul>
            ) : (
              <p className="muted list-empty">
                {plan.connections.length && !plan.later.length
                  ? `No direct train to ${toName}. These need a change.`
                  : `No trains to ${toName} in the next 90 minutes.`}
              </p>
            )}
            {plan.missed.length > 0 && (
              <>
                <p className="list-label">Not going to {toName} today</p>
                <ul aria-label="Diverted trains">
                  {plan.missed.map((t) => (
                    <li key={t.code} className="row journey" data-gone="true">
                      <span className="when">
                        <strong>{t.depart}</strong>
                      </span>
                      <span className="row-icon" aria-hidden>
                        <Split size={16} strokeWidth={STROKE} />
                      </span>
                      <span className="row-main">
                        <span className="row-title">Usually to {t.destination}</span>
                        <RowNote>{t.note}</RowNote>
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {plan.later.length > 0 && (
              <>
                <p className="list-label">{journeys.length ? 'After that, from the timetable' : 'Next, from the timetable'}</p>
                <ul aria-label={`Later trains to ${toName}`}>
                  {plan.later.map((j) => (
                    <JourneyRow key={`${j.code}-${j.depart}`} journey={j} toName={toName} onShow={onShowTrain} />
                  ))}
                </ul>
              </>
            )}
            {plan.connections.length > 0 && (
              <>
                <p className="list-label">{journeys.length ? 'Sooner, with a change' : 'With a change'}</p>
                <ul aria-label={`Journeys to ${toName} with a change`}>
                  {plan.connections.map((c) => (
                    <ItineraryRow key={c.legs.map((l) => (l.kind === 'train' ? l.code : l.via)).join('-')} itinerary={c} modeOf={modeOf} onShow={onShowTrain} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Mode from the live map, else the train code: E is DART, A is intercity. */
function guessMode(j: { code: string; dart: boolean }, live?: Mode): Mode {
  if (live) return live;
  if (j.dart) return 'dart';
  return /^A/.test(j.code) ? 'intercity' : 'commuter';
}

/** A journey with a change: its times, then each leg in order. */
function ItineraryRow({
  itinerary: c,
  modeOf,
  onShow,
}: {
  itinerary: Itinerary;
  modeOf: (code: string) => Mode | undefined;
  onShow: (code: string) => void;
}) {
  const changes = c.changes === 1 ? '1 change' : `${c.changes} changes`;
  return (
    <li className="itinerary">
      <div className="itinerary-head">
        <span className="when">
          <strong>{c.depart}</strong>
          <span className="muted">{c.day === 'tomorrow' && c.departIn > 6 * 60 ? 'Tomorrow' : inMinutes(c.departIn)}</span>
        </span>
        <span className="row-main">
          <span className="row-title">
            {changes} · {inMinutes(c.duration)}
          </span>
          {c.risk && <span className="delay late">Tight connection</span>}
        </span>
        <span className="arrive">
          <span>
            <span className="visually-hidden">Arrives </span>
            {c.arrive}
          </span>
        </span>
      </div>
      <ol className="legs">
        {c.legs.map((l, k) => {
          if (l.kind === 'link') {
            return (
              <li key={k} className="leg leg-link">
                <span className="leg-time" aria-hidden />
                <span className="leg-body">
                  {l.via} to {l.to}
                  <span className="muted"> · allow {l.minutes} min</span>
                </span>
              </li>
            );
          }
          const live = modeOf(l.code);
          const m = MODE_BY_ID[guessMode(l, live)];
          const delay = l.live ? delayText(l.late) : null;
          const body = (
            <>
              <span className="leg-time">{l.depart}</span>
              <span className="leg-body">
                <span>
                  {m.label} to {l.destination}
                  {delay && <span className={`delay ${(l.late ?? 0) >= 5 ? 'late' : ''}`}> · {delay}</span>}
                </span>
                <span className="muted">
                  {l.from} to {l.to}, arrives {l.arrive}
                  {l.stops ? ` · ${l.stops} stop${l.stops === 1 ? '' : 's'}` : ''}
                </span>
                {l.left && <RowNote>May be gone: Irish Rail shows it leaving at {l.left}</RowNote>}
                {l.odds && (
                  <span className={l.odds.made / l.odds.days < 0.8 ? 'odds late' : 'odds'}>
                    You’d have made this change {l.odds.made === l.odds.days ? `on all ${l.odds.days}` : `on ${l.odds.made} of the last ${l.odds.days}`} recorded days
                  </span>
                )}
              </span>
            </>
          );
          return (
            <li key={k} className="leg" style={{ '--mode': m.color } as React.CSSProperties}>
              {live ? (
                <button className="leg-button" onClick={() => onShow(l.code)} aria-label={`${l.depart} ${m.label} to ${l.destination}. Show on map.`}>
                  {body}
                </button>
              ) : (
                <div className="leg-button">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </li>
  );
}

function JourneyRow({
  journey: j,
  toName,
  mode,
  onShow,
}: {
  journey: Journey;
  toName: string;
  mode?: Mode;
  onShow: (code: string) => void;
}) {
  const m = MODE_BY_ID[guessMode(j, mode)];
  const Icon = MODE_ICONS[m.mode];
  const delay = j.source === 'timetable' || j.left ? null : delayText(j.late);
  const onMap = Boolean(mode);
  const estimated = j.source !== 'live';
  const content = (
    <>
      <span className="when">
        <strong>{j.depart}</strong>
        {/* A countdown reads better than "Tomorrow" for a train just after midnight. */}
        <span className="muted">{j.day === 'tomorrow' && j.departIn > 6 * 60 ? 'Tomorrow' : j.left ? 'Left early?' : inMinutes(j.departIn)}</span>
      </span>
      <span className="row-icon" aria-hidden>
        <Icon size={16} strokeWidth={STROKE} />
      </span>
      <span className="row-main">
        <span className="row-title">
          {m.label} to {j.destination}
        </span>
        <span className="muted">
          {j.stopsBetween === 0 ? 'Non-stop' : `${j.stopsBetween} stop${j.stopsBetween === 1 ? '' : 's'}`} · {j.duration} min
        </span>
        {j.left && <RowNote>May be gone: Irish Rail shows it leaving at {j.left}</RowNote>}
        {j.note && <RowNote>{j.note}</RowNote>}
      </span>
      <span className="arrive">
        <span>
          <span className="visually-hidden">Arrives {toName} </span>
          {estimated && <span title="Estimated from the timetable">≈</span>}
          {j.arrive}
        </span>
        {delay && <span className={`delay ${(j.late ?? 0) >= 5 ? 'late' : ''}`}>{delay}</span>}
      </span>
    </>
  );
  return (
    <li>
      {onMap ? (
        <button
          className="row journey" data-gone={Boolean(j.left)}
          onClick={() => onShow(j.code)}
          style={{ '--mode': m.color } as React.CSSProperties}
          aria-label={`${j.depart} ${m.label} to ${j.destination}, arrives ${toName} ${j.arrive}.${j.left ? ` May be gone: Irish Rail shows it leaving at ${j.left}.` : ''}${j.note ? ` ${j.note}.` : ''} Show on map.`}
        >
          {content}
        </button>
      ) : (
        <div className="row journey" data-gone={Boolean(j.left)} style={{ '--mode': m.color } as React.CSSProperties}>
          {content}
        </div>
      )}
    </li>
  );
}
