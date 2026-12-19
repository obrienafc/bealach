'use client';

import { Check, Crosshair, List, Map as MapIcon, Minus, RefreshCw, Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MODE_BY_ID, MODES, type Mode, type Vehicle } from '@/lib/vehicles';
import { ago, delayText } from './format';
import { GitHubMark, MODE_ICONS, STROKE } from './icons';
import { Planner } from './Planner';
import { StopBoard } from './StopBoard';
import { TrainStops } from './TrainStops';
import { trainPhoto } from '@/lib/trainPhotos';
import { busFacilities, facilities, type Facility } from '@/lib/facilities';
import type { BusDetail } from '@/lib/journeys';
import { ThemeToggle } from './ThemeToggle';
import { TransitMap } from './TransitMap';
import { useIsDark, useReducedMotion } from './useAppearance';
import { useFeed } from './useFeed';

const TRAINS_EVERY = 20_000;
const BUSES_EVERY = 30_000;
const LUAS_EVERY = 30_000;
// Irish Rail refreshes about once a minute; after this long, say so.
const STALE_AFTER = 3 * 60_000;

function matches(v: Vehicle, q: string) {
  if (!q) return true;
  const needle = q.toLowerCase();
  // Route numbers match exactly ("46" shouldn't find "146"); text matches anywhere.
  if (v.label.toLowerCase() === needle) return true;
  if (v.mode === 'bus' && /^\d+[a-z]?$/i.test(q)) return false;
  return [v.label, v.title, v.to, v.next, v.status].some((s) => s?.toLowerCase().includes(needle));
}

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

const DUBLIN_TIME = new Intl.DateTimeFormat('en-IE', { timeZone: 'Europe/Dublin', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dublinTime = (now: number) => DUBLIN_TIME.format(now);

function readParams() {
  const p = new URLSearchParams(location.search);
  return { selected: p.get('v'), query: p.get('q') ?? '' };
}

export function Bealach({ busesEnabled }: { busesEnabled: boolean }) {
  const trains = useFeed('/api/trains', TRAINS_EVERY);
  const buses = useFeed(busesEnabled ? '/api/buses' : null, BUSES_EVERY);
  const trams = useFeed(busesEnabled ? '/api/luas' : null, LUAS_EVERY);
  const dark = useIsDark();
  const reducedMotion = useReducedMotion();
  const now = useNow(5_000);

  const [hidden, setHidden] = useState<Set<Mode>>(new Set());
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'map' | 'list'>('map');
  // "Trains": which train gets me there. "Bus stops": what's coming to my stop.
  // "Live map": everything moving now.
  const [tab, setTab] = useState<'plan' | 'stops' | 'live'>('plan');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  // Read on first render (the map is created client-side only), so the
  // initial fit uses the right padding. Padding isn't rendered, so this can't
  // cause a hydration mismatch.
  const [wide, setWide] = useState(() => (typeof window === 'undefined' ? true : innerWidth >= 768));

  // Selection and search live in the URL, so a link can point at one train.
  useEffect(() => {
    const { selected, query } = readParams();
    if (selected) {
      setSelectedId(selected);
      setFollow(true);
    }
    setQuery(query);
    // Links to a vehicle or a search open on the live map.
    if (selected || query) setTab('live');
  }, []);
  // Skips its first run, which would write the empty initial state over the
  // link before the effect above has read it.
  const urlReady = useRef(false);
  useEffect(() => {
    if (!urlReady.current) {
      urlReady.current = true;
      return;
    }
    const url = new URL(location.href);
    if (selectedId) url.searchParams.set('v', selectedId);
    else url.searchParams.delete('v');
    if (query) url.searchParams.set('q', query);
    else url.searchParams.delete('q');
    history.replaceState(null, '', url);
  }, [selectedId, query]);

  useEffect(() => {
    const measure = () => setWide(innerWidth >= 768);
    measure();
    addEventListener('resize', measure);
    return () => removeEventListener('resize', measure);
  }, []);

  const all = useMemo(
    () => [...trains.vehicles, ...trams.vehicles, ...buses.vehicles],
    [trains.vehicles, trams.vehicles, buses.vehicles],
  );
  const searched = useMemo(() => all.filter((v) => matches(v, query.trim())), [all, query]);
  const visible = useMemo(() => searched.filter((v) => !hidden.has(v.mode)), [searched, hidden]);
  const counts = useMemo(() => {
    const c = Object.fromEntries(MODES.map((m) => [m.mode, 0])) as Record<Mode, number>;
    for (const v of searched) c[v.mode]++;
    return c;
  }, [searched]);
  const selected = all.find((v) => v.id === selectedId) ?? null;

  // Keep fitted and followed vehicles clear of the floating panels.
  const padding = useMemo(
    () =>
      wide
        ? { top: 40, bottom: 40, left: 480, right: selected ? 400 : 40 }
        : { top: 220, bottom: selected ? 320 : 40, left: 24, right: 24 },
    [wide, Boolean(selected)], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Trains always; buses and Luas with an NTA key.
  const modes = MODES.filter((m) => busesEnabled || (m.mode !== 'bus' && m.mode !== 'luas'));
  const loading = trains.loading || buses.loading || trams.loading;
  const failed = trains.error && trains.vehicles.length === 0 && !trains.loading;
  const updated = trains.updated;
  const stale = updated ? now - updated.getTime() > STALE_AFTER : false;

  const toggle = (mode: Mode) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(mode)) next.delete(mode);
      else next.add(mode);
      return next;
    });

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    setFollow(false);
  }, []);

  const trainModes = useMemo(() => new Map(trains.vehicles.map((v) => [v.label, v.mode])), [trains.vehicles]);
  const modeOf = useCallback((code: string) => trainModes.get(code), [trainModes]);
  const showVehicle = useCallback((id: string) => {
    setSelectedId(id);
    setFollow(true);
    // On a phone the planner covers the map, so step aside.
    if (innerWidth < 768) setTab('live');
  }, []);
  const showTrain = useCallback((code: string) => showVehicle(`train:${code}`), [showVehicle]);

  const noun = busesEnabled ? (visible.length === 1 ? 'vehicle' : 'vehicles') : visible.length === 1 ? 'train' : 'trains';

  return (
    <main className="app">
      <TransitMap
        vehicles={visible}
        selectedId={selectedId}
        follow={follow}
        dark={dark}
        reducedMotion={reducedMotion}
        padding={padding}
        onSelect={select}
      />

      <div className="top-actions">
        <ThemeToggle />
        <a className="icon-button" href="https://github.com/obrienafc/bealach" aria-label="Bealach on GitHub" title="GitHub">
          <GitHubMark />
        </a>
      </div>

      <section className={`panel ${tab !== 'live' || view === 'list' ? 'expanded' : ''}`} aria-label="Bealach">
        <header className="brand">
          <h1 className="wordmark">
            bealach<span aria-hidden>.</span>
          </h1>
          <p className="brand-meta" suppressHydrationWarning>
            <span className="clock-dot" aria-hidden />
            <span className="visually-hidden">Time in Dublin: </span>Dublin {dublinTime(now)}
          </p>
        </header>
        <p className="tagline">Which train gets you there. Ireland’s trains{busesEnabled ? ' and buses' : ''}, live.</p>

        <div className="tabs" role="radiogroup" aria-label="Mode">
          <button role="radio" aria-checked={tab === 'plan'} onClick={() => setTab('plan')}>
            Trains <span className="num">(01)</span>
          </button>
          {busesEnabled && (
            <button role="radio" aria-checked={tab === 'stops'} onClick={() => setTab('stops')}>
              Bus stops <span className="num">(02)</span>
            </button>
          )}
          <button role="radio" aria-checked={tab === 'live'} onClick={() => setTab('live')}>
            Live map <span className="num">({busesEnabled ? '03' : '02'})</span>
          </button>
        </div>

        {tab === 'plan' ? (
          <Planner now={now} modeOf={modeOf} onShowTrain={showTrain} />
        ) : tab === 'stops' ? (
          <StopBoard now={now} onShowVehicle={showVehicle} />
        ) : (
          <>
          <div className="hero" aria-live="polite">
            {failed ? (
              <div className="state">
                <p className="state-title">Couldn’t reach Irish Rail</p>
                <p className="muted">{trains.error}</p>
                <button className="button" onClick={trains.retry}>
                  <RefreshCw size={16} strokeWidth={STROKE} aria-hidden /> Try again
                </button>
              </div>
            ) : loading && all.length === 0 ? (
              <>
                <span className="count placeholder" aria-hidden>
                  00
                </span>
                <span className="muted">Finding trains…</span>
              </>
            ) : all.length === 0 ? (
              <div className="state">
                <p className="state-title">No trains running right now</p>
                <p className="muted">Irish Rail services run from about 5:30am to midnight.</p>
              </div>
            ) : (
              <>
                <span className="count">{visible.length.toLocaleString('en-IE')}</span>
                <span className="muted">
                  {noun} {query ? `matching “${query.trim()}”` : 'moving now'}
                </span>
              </>
            )}
          </div>

          <label className="search">
            <Search size={16} strokeWidth={STROKE} aria-hidden />
            <input
              type="search"
              placeholder={busesEnabled ? 'Route, train or station' : 'Train or station'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Filter by route, train code or station"
              enterKeyHint="search"
            />
            {query && (
              <button className="clear" onClick={() => setQuery('')} aria-label="Clear search">
                <X size={14} strokeWidth={STROKE} aria-hidden />
              </button>
            )}
          </label>

          <div className="chips" role="group" aria-label="Show services">
            {modes.map((m) => (
              <button
                key={m.mode}
                className="chip"
                aria-pressed={!hidden.has(m.mode)}
                onClick={() => toggle(m.mode)}
                style={{ '--mode': m.color } as React.CSSProperties}
              >
                <span className="dot" aria-hidden />
                {m.plural}
                <span className="chip-count">{counts[m.mode]}</span>
              </button>
            ))}
          </div>

          <div className="panel-foot">
            <p className={`status ${stale || trains.error ? 'warn' : ''}`}>
              <span className="live-dot" aria-hidden />
              {trains.error && updated
                ? `Couldn’t refresh, showing ${ago(updated, now)}`
                : trains.error
                  ? 'Retrying every 20 seconds'
                : stale && updated
                  ? `Feed delayed, last update ${ago(updated, now)}`
                  : updated
                    ? `Live, updated ${ago(updated, now)}`
                    : 'Connecting…'}
            </p>
            <div className="segmented" role="radiogroup" aria-label="View">
              <button role="radio" aria-checked={view === 'map'} onClick={() => setView('map')}>
                <MapIcon size={14} strokeWidth={STROKE} aria-hidden /> Map
              </button>
              <button role="radio" aria-checked={view === 'list'} onClick={() => setView('list')}>
                <List size={14} strokeWidth={STROKE} aria-hidden /> List
              </button>
            </div>
          </div>

          {view === 'list' && <VehicleList vehicles={visible} selectedId={selectedId} onSelect={(id) => {
            setSelectedId(id);
            setFollow(true);
            if (innerWidth < 768) setView('map');
          }} />}
          </>
        )}

        <footer className="credits">
          Train data: Iarnród Éireann{busesEnabled ? '. Bus and Luas data: NTA, CC BY 4.0' : ''}.{' '}
          Built by <a href="https://patrickob.tech">Patrick O’Brien</a>.
        </footer>
      </section>

      {selected && (
        <VehicleCard
          vehicle={selected}
          now={now}
          follow={follow}
          onFollow={() => setFollow((f) => !f)}
          onClose={() => select(null)}
        />
      )}
      {selectedId && !selected && !loading && (
        <aside className="card" aria-live="polite">
          <div className="card-head">
            <div>
              <p className="card-title">Not running now</p>
              <p className="muted">This service has finished or hasn’t started yet.</p>
            </div>
            <button className="icon-button" onClick={() => select(null)} aria-label="Close">
              <X size={16} strokeWidth={STROKE} aria-hidden />
            </button>
          </div>
        </aside>
      )}
    </main>
  );
}

function VehicleList({
  vehicles,
  selectedId,
  onSelect,
}: {
  vehicles: Vehicle[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  // Most-delayed trains first: the list answers "what's running late?".
  const sorted = useMemo(
    () => [...vehicles].sort((a, b) => (b.delay ?? -99) - (a.delay ?? -99) || a.label.localeCompare(b.label)),
    [vehicles],
  );
  const shown = sorted.slice(0, 300);
  if (!vehicles.length) return <p className="muted list-empty">Nothing matches.</p>;
  return (
    <div className="list">
      <ul>
        {shown.map((v) => {
          const Icon = MODE_ICONS[v.mode];
          const delay = delayText(v.delay);
          return (
            <li key={v.id}>
              <button
                className="row"
                aria-current={v.id === selectedId}
                onClick={() => onSelect(v.id)}
                style={{ '--mode': MODE_BY_ID[v.mode].color } as React.CSSProperties}
              >
                <span className="row-icon" aria-hidden>
                  <Icon size={16} strokeWidth={STROKE} />
                </span>
                <span className="row-main">
                  <span className="row-title">
                    <strong>{v.label}</strong> {v.to ? `to ${v.to}` : v.title}
                  </span>
                  <span className="muted">{v.status ?? v.operator}</span>
                </span>
                {delay && <span className={`delay ${(v.delay ?? 0) >= 5 ? 'late' : ''}`}>{delay}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {sorted.length > shown.length && (
        <p className="muted list-empty">Showing 300 of {sorted.length.toLocaleString('en-IE')}. Search to narrow down.</p>
      )}
    </div>
  );
}

function VehicleCard({
  vehicle: v,
  now,
  follow,
  onFollow,
  onClose,
}: {
  vehicle: Vehicle;
  now: number;
  follow: boolean;
  onFollow: () => void;
  onClose: () => void;
}) {
  const mode = MODE_BY_ID[v.mode];
  const Icon = MODE_ICONS[v.mode];
  const delay = delayText(v.delay);
  const isTrain = v.mode === 'dart' || v.mode === 'commuter' || v.mode === 'intercity';
  const busId = v.mode === 'bus' && v.id.startsWith('bus:') ? v.id.slice(4) : null;
  const bus = useBus(busId);
  // The bus photos are double-deckers, so not for a bus known to be single-deck.
  const photo = bus?.deck === 1 ? null : trainPhoto(v);
  const busModel = bus ? [bus.fuel && FUEL[bus.fuel], bus.model].filter(Boolean).join(' · ') : '';
  return (
    <aside className={`card ${isTrain ? 'card-train' : ''}`} aria-label={`${mode.label} ${v.label}`} style={{ '--mode': mode.color } as React.CSSProperties}>
      {photo && (
        <figure className="card-photo">
          {/* Small, fixed images from public/; next/image would add nothing here. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.src} alt={`Usual ${photo.kind} on this service: ${photo.type}`} width={960} height={640} decoding="async" style={photo.position ? { objectPosition: photo.position } : undefined} />
          <figcaption>
            Usual {photo.kind}: {photo.type.split(',')[0]}. Photo{' '}
            <a href={photo.source} target="_blank" rel="noreferrer">
              {photo.credit}
            </a>
            ,{' '}
            <a href={photo.licenseUrl} target="_blank" rel="noreferrer">
              {photo.license}
            </a>
          </figcaption>
        </figure>
      )}
      <div className="card-head">
        <span className="card-icon" aria-hidden>
          <Icon size={20} strokeWidth={STROKE} />
        </span>
        <div className="card-heading">
          <p className="eyebrow">
            {mode.label} · {v.label}
          </p>
          <p className="card-title">{v.to ? `To ${v.to}` : v.title}</p>
        </div>
        <button className="icon-button" onClick={onClose} aria-label="Close">
          <X size={16} strokeWidth={STROKE} aria-hidden />
        </button>
      </div>

      {delay && <p className={`card-delay ${(v.delay ?? 0) >= 5 ? 'late' : ''}`}>{delay}</p>}
      <OnBoard list={busId ? (bus ? busFacilities(bus) : null) : facilities(v)} />
      {v.estimated && (
        <p className="card-note">Luas trams don’t share their location, so this is estimated from the timetable and live delays.</p>
      )}

      <dl className="facts">
        {v.title && v.to && (
          <div>
            <dt>Route</dt>
            <dd>{v.title}</dd>
          </div>
        )}
        {!isTrain && v.departed && (
          <div>
            <dt>Scheduled departure</dt>
            <dd>{v.departed}</dd>
          </div>
        )}
        {!isTrain && v.status && (
          <div>
            <dt>{v.estimated ? 'Now' : 'Last seen'}</dt>
            <dd>{v.status}</dd>
          </div>
        )}
        {!isTrain && v.next && (
          <div>
            <dt>Next stop</dt>
            <dd>{v.next}</dd>
          </div>
        )}
        {v.operator && !isTrain && (
          <div>
            <dt>Operator</dt>
            <dd>{v.operator}</dd>
          </div>
        )}
        {bus?.fleet && (
          <div>
            <dt>Fleet number</dt>
            <dd>{bus.fleet}</dd>
          </div>
        )}
        {bus?.reg && (
          <div>
            <dt>Registration</dt>
            <dd>{bus.reg}</dd>
          </div>
        )}
        {busModel && (
          <div>
            <dt>Bus</dt>
            <dd>{busModel}</dd>
          </div>
        )}
        {v.seen && (
          <div>
            <dt>Position from</dt>
            <dd>{ago(new Date(v.seen), now)}</dd>
          </div>
        )}
      </dl>

      {isTrain && <TrainStops code={v.label} />}

      {bus && busId && (
        <p className="card-note">
          Bus details from{' '}
          <a href={`https://bustimes.org/vehicles/ie-${encodeURIComponent(busId)}`} target="_blank" rel="noreferrer">
            bustimes.org
          </a>{' '}
          contributors, as of {bus.updated}.
        </p>
      )}

      <button className="button" aria-pressed={follow} onClick={onFollow}>
        <Crosshair size={16} strokeWidth={STROKE} aria-hidden />
        {follow ? 'Following' : 'Follow on map'}
      </button>
    </aside>
  );
}

const FUEL: Record<string, string> = { electric: 'Electric', hybrid: 'Hybrid', hydrogen: 'Hydrogen' };

/** One bus's fleet record by NTA vehicle ID, or null while loading or unknown. */
function useBus(id: string | null) {
  const [bus, setBus] = useState<(BusDetail & { updated: string }) | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    fetch(`/api/bus?id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => live && setBus(b))
      .catch(() => {});
    return () => {
      live = false;
      setBus(null);
    };
  }, [id]);
  return bus;
}

/** A short checklist of what's on board: toilet, Wi-Fi, sockets, food, bikes. */
function OnBoard({ list }: { list: Facility[] | null }) {
  if (!list) return null;
  return (
    <section aria-label="On board">
      <ul className="onboard">
        {list.map((f) => {
          const Icon = f.has === true ? Check : f.has === false ? X : Minus;
          const state = f.has === true ? 'yes' : f.has === false ? 'no' : 'some';
          return (
            <li key={f.label} data-has={state} title={f.note}>
              <Icon size={14} strokeWidth={STROKE} aria-hidden />
              <span>
                <span className="visually-hidden">{state === 'yes' ? 'Yes: ' : state === 'no' ? 'No: ' : 'Some: '}</span>
                {f.label}
                {f.note && f.label === 'Bikes' && <span className="onboard-note"> · {f.note}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
