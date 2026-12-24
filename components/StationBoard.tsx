'use client';

import { ExternalLink, Maximize, RefreshCw, Star } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import stationsJson from '@/data/stations.json';
import { stationFacilities } from '@/lib/facilities';
import type { Station, StationBoard as Board, StationTrain } from '@/lib/journeys';
import { MODE_BY_ID, type Mode } from '@/lib/vehicles';
import { Alerts } from './Alerts';
import { ago, delayText, inMinutes } from './format';
import { MODE_ICONS, STROKE } from './icons';
import { OnBoard } from './OnBoard';
import { RowNote } from './RowNote';
import { StationPicker } from './StationPicker';

const STATIONS = stationsJson as unknown as Station[];
const BY_CODE = new Map(STATIONS.map((s) => [s[0], s]));
const REFRESH_EVERY = 30_000;
const STATION_KEY = 'bealach:station';
const SAVED_KEY = 'bealach:saved-stations';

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

/** Polls /api/station for one station while the page is visible. */
function useBoard(code: string | null) {
  const [board, setBoard] = useState<Board | null>(null);
  const [fetched, setFetched] = useState<Date | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    clearTimeout(timer.current);
    if (!code) return;
    try {
      const res = await fetch(`/api/station?code=${encodeURIComponent(code)}`);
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
  }, [code]);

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

/** One station: its live departures board, what it has, and a photo. */
export function StationBoard({
  now,
  modeOf,
  onShowTrain,
}: {
  now: number;
  modeOf: (code: string) => Mode | undefined;
  onShowTrain: (code: string) => void;
}) {
  const [code, setCode] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  useEffect(() => {
    const last = readJson<string | null>(STATION_KEY, null);
    if (last && BY_CODE.has(last)) setCode(last);
    setSaved(readJson<string[]>(SAVED_KEY, []).filter((c) => BY_CODE.has(c)));
  }, []);
  const choose = (c: string) => {
    setCode(c);
    writeJson(STATION_KEY, c);
  };
  const isSaved = Boolean(code && saved.includes(code));
  const toggleSaved = () => {
    if (!code) return;
    const next = isSaved ? saved.filter((c) => c !== code) : [...saved, code];
    setSaved(next);
    writeJson(SAVED_KEY, next);
  };

  const { board, fetched, error, retry } = useBoard(code);
  const station = code ? BY_CODE.get(code) ?? null : null;
  const facilities = stationFacilities(board?.facts);

  return (
    <div className="planner">
      <StationPicker label="Station" stations={STATIONS} value={station} onChange={choose} placeholder="Station" />
      {saved.length > 0 && (
        <div className="commutes" role="group" aria-label="Saved stations">
          {saved.map((c) => (
            <button key={c} className="chip" aria-pressed={c === code} onClick={() => choose(c)}>
              {BY_CODE.get(c)?.[1]}
            </button>
          ))}
        </div>
      )}

      {!station ? (
        <p className="muted planner-hint">Pick a station to see its next trains, and what it has: toilets, step-free access, parking and more.</p>
      ) : (
        <>
          {board?.photo && (
            <figure className="station-photo">
              {/* A Wikimedia Commons thumbnail; next/image would need remote config for no gain here. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={board.photo.src} alt={`${board.station.name} station`} width={960} height={540} decoding="async" />
              <figcaption>
                Photo{' '}
                <a href={board.photo.source} target="_blank" rel="noreferrer">
                  {board.photo.credit}
                </a>
                ,{' '}
                {board.photo.licenseUrl ? (
                  <a href={board.photo.licenseUrl} target="_blank" rel="noreferrer">
                    {board.photo.license}
                  </a>
                ) : (
                  board.photo.license
                )}
              </figcaption>
            </figure>
          )}
          <Alerts match={(a) => a.mode === 'rail' && (!a.stations || a.stations.includes(station[0]))} />
          {facilities && <OnBoard list={facilities} label="At the station" />}
          {board?.page && (
            <a className="station-more" href={board.page} target="_blank" rel="noreferrer">
              Opening hours, access and parking on irishrail.ie
              <ExternalLink size={12} strokeWidth={STROKE} aria-hidden />
            </a>
          )}

          <div className="results-head">
            <p className={`status ${error ? 'warn' : ''}`} aria-live="polite">
              <span className="live-dot" aria-hidden />
              {error && board && fetched
                ? `Couldn’t refresh, showing ${ago(fetched, now)}`
                : error
                  ? error
                  : board && fetched
                    ? `Live, updated ${ago(fetched, now)}`
                    : 'Checking trains…'}
            </p>
            <button className="save" aria-pressed={isSaved} onClick={toggleSaved}>
              <Star size={14} strokeWidth={STROKE} aria-hidden fill={isSaved ? 'currentColor' : 'none'} />
              {isSaved ? 'Saved' : 'Save'}
            </button>
          </div>
          <div className="list">
            {error && !board ? (
              <div className="state list-empty">
                <button className="button" onClick={retry}>
                  <RefreshCw size={16} strokeWidth={STROKE} aria-hidden /> Try again
                </button>
              </div>
            ) : !board ? (
              <p className="muted list-empty">Finding trains…</p>
            ) : board.trains.length === 0 ? (
              <p className="muted list-empty">No trains at {board.station.name} in the next 90 minutes.</p>
            ) : (
              <ul aria-label={`Next trains at ${board.station.name}`}>
                {board.trains.map((t) => (
                  <TrainRow key={t.code} t={t} mode={modeOf(t.code)} onShow={onShowTrain} />
                ))}
              </ul>
            )}
            {board && (
              <Link className="station-more stop-foot" href={`/board?station=${board.station.code}`}>
                <Maximize size={12} strokeWidth={STROKE} aria-hidden /> Full-screen board
              </Link>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function TrainRow({ t, mode, onShow }: { t: StationTrain; mode?: Mode; onShow: (code: string) => void }) {
  const m = MODE_BY_ID[mode ?? (t.dart ? 'dart' : /^A/.test(t.code) ? 'intercity' : 'commuter')];
  const Icon = MODE_ICONS[m.mode];
  const status = t.gone ? null : delayText(t.late);
  const title = t.terminates ? `${m.label} from ${t.origin}` : `${m.label} to ${t.destination}`;
  const content = (
    <>
      <span className="when">
        <strong>{t.expected || t.scheduled}</strong>
        <span className="muted">{inMinutes(t.dueIn)}</span>
      </span>
      <span className="row-icon" aria-hidden>
        <Icon size={16} strokeWidth={STROKE} />
      </span>
      <span className="row-main">
        <span className="row-title">{title}</span>
        <span className="muted">{t.terminates ? 'Arrives and terminates here' : (t.status ?? `From ${t.origin}`)}</span>
        {t.gone && <RowNote>May be gone: Irish Rail shows it past here</RowNote>}
        {t.note && <RowNote>{t.note}</RowNote>}
      </span>
      <span className={`delay stop-status ${t.late >= 5 ? 'late' : ''}`}>{status}</span>
    </>
  );
  return (
    <li>
      {mode ? (
        <button
          className="row journey" data-gone={Boolean(t.gone)}
          onClick={() => onShow(t.code)}
          style={{ '--mode': m.color } as React.CSSProperties}
          aria-label={`${t.expected} ${title}, ${status}.${t.gone ? ' May be gone: Irish Rail shows it past here.' : ''}${t.note ? ` ${t.note}.` : ''} Show on map.`}
        >
          {content}
        </button>
      ) : (
        <div className="row journey" data-gone={Boolean(t.gone)} style={{ '--mode': m.color } as React.CSSProperties}>
          {content}
        </div>
      )}
    </li>
  );
}
