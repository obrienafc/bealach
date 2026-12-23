'use client';

import { useMemo, useState } from 'react';
import type { BusRank, League as Data, TrainRank } from '@/lib/insights';
import { useJson } from './useJson';

const SHOWN = 20;
type View = 'buses' | 'routes' | 'services';

const pct = (a: number, b: number) => (b ? Math.round((100 * a) / b) : 0);
/** One decimal place, for the headline figure. */
const pct1 = (a: number, b: number) => (b ? (Math.round((1000 * a) / b) / 10).toLocaleString('en-IE') : '0');
const day = (d: string) =>
  new Date(`${d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d}T12:00:00Z`).toLocaleDateString('en-IE', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
const minutes = (m: number) => (m > 0 ? `${m} min late` : m < 0 ? `${-m} min early` : 'on time');

export function League() {
  const { data, error, retry } = useJson<Data>('/api/league');
  const [view, setView] = useState<View>('buses');
  const [operator, setOperator] = useState('');
  const [all, setAll] = useState(false);
  const operators = useMemo(() => [...new Set(data?.buses?.routes.map((r) => r.operator) ?? [])].sort(), [data]);

  if (error && !data)
    return (
      <div className="state">
        <p className="muted">{error}</p>
        <button className="button" onClick={retry}>
          Try again
        </button>
      </div>
    );
  if (!data) return <p className="muted">Working out the table…</p>;

  const { buses, trains } = data;
  const busRows = buses?.routes.filter((r) => !operator || r.operator === operator) ?? [];
  const trainRows = (view === 'routes' ? trains?.routes : trains?.services) ?? [];
  const rows = view === 'buses' ? busRows : trainRows;
  const choose = (v: View) => {
    setView(v);
    setAll(false);
  };

  return (
    <>
      <div className="tabs" role="radiogroup" aria-label="Table">
        <button role="radio" aria-checked={view === 'buses'} onClick={() => choose('buses')}>
          Ghost buses
        </button>
        <button role="radio" aria-checked={view === 'routes'} onClick={() => choose('routes')}>
          Train routes
        </button>
        <button role="radio" aria-checked={view === 'services'} onClick={() => choose('services')}>
          Single trains
        </button>
      </div>

      {view === 'buses' && buses && (
        <>
          <p className="figure">
            <strong>{pct1(buses.expected - buses.tracked, buses.expected)}%</strong>
            <span className="muted">
              of {buses.expected.toLocaleString('en-IE')} timetabled buses never appeared on live tracking, {day(buses.from)} to {day(buses.to)}
            </span>
          </p>
          <div className="commutes" role="group" aria-label="Operator">
            {['', ...operators].map((o) => (
              <button key={o} className="chip" aria-pressed={operator === o} onClick={() => setOperator(o)}>
                {o || 'All'}
              </button>
            ))}
          </div>
        </>
      )}
      {view !== 'buses' && trains && (
        <p className="figure">
          <strong>{pct1(trains.onTime, trains.runs)}%</strong>
          <span className="muted">
            of {trains.runs.toLocaleString('en-IE')} trains recorded since {day(trains.since)} arrived within 5 minutes of time
          </span>
        </p>
      )}

      {rows.length === 0 ? (
        <p className="muted">Not enough recorded yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="rank">
            <thead>
              <tr>
                <th scope="col">
                  <span className="visually-hidden">Rank</span>
                </th>
                <th scope="col">{view === 'services' ? 'Train' : 'Route'}</th>
                <th scope="col" className="n">
                  {view === 'buses' ? 'Didn’t show' : 'On time'}
                </th>
                <th scope="col" className="n wide-only">
                  {view === 'buses' ? 'Buses' : 'Average'}
                </th>
              </tr>
            </thead>
            <tbody>
              {view === 'buses'
                ? busRows.slice(0, all ? undefined : SHOWN).map((r, i) => <BusRow key={`${r.operator}-${r.route}`} r={r} i={i} />)
                : trainRows
                    .slice(0, all ? undefined : SHOWN)
                    .map((r, i) => <TrainRow key={`${r.code}-${r.origin}-${r.destination}-${r.depart}`} r={r} i={i} />)}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > SHOWN && !all && (
        <button className="button" onClick={() => setAll(true)}>
          Show all {rows.length}
        </button>
      )}

      <section className="notes" aria-labelledby="how">
        <h2 id="how">How this is worked out</h2>
        {view === 'buses' ? (
          <>
            <p>
              Every three minutes Bealach reads the National Transport Authority’s live feed and notes which timetabled buses have a vehicle reporting.
              A bus counts as a no-show if none ever did. Some of those ran with their tracker off or under a different trip, so this is
              the share that were invisible to passengers, and not proof that a bus didn’t run.
            </p>
            <p>
              Times when Bealach wasn’t watching are left out. So are routes that never appear on live tracking, and routes with fewer than 50 buses.
            </p>
          </>
        ) : (
          <p>
            Arrival times at the last station, from Irish Rail’s own records. Trains whose arrival wasn’t reported are left out, which covers
            most of the Cork commuter lines and the Belfast line. A route needs 10 recorded trains to be listed, and a single train needs 3.
          </p>
        )}
        <p>
          The code is open: <a href="https://github.com/obrienafc/bealach">github.com/obrienafc/bealach</a>. You’re welcome to quote these figures
          with a link.
        </p>
      </section>
    </>
  );
}

function BusRow({ r, i }: { r: BusRank; i: number }) {
  return (
    <tr>
      <td className="pos">{i + 1}</td>
      <td>
        <strong>{r.route}</strong> {r.name}
        <span className="muted sub">{r.operator}</span>
      </td>
      <td className="n big">{pct(r.expected - r.tracked, r.expected)}%</td>
      <td className="n muted wide-only">
        {(r.expected - r.tracked).toLocaleString('en-IE')} of {r.expected.toLocaleString('en-IE')}
      </td>
    </tr>
  );
}

function TrainRow({ r, i }: { r: TrainRank; i: number }) {
  return (
    <tr>
      <td className="pos">{i + 1}</td>
      <td>
        {r.depart && <strong>{r.depart} </strong>}
        {r.origin} to {r.destination}
        <span className="muted sub">
          {r.onTime} of {r.runs} on time, worst {minutes(r.worst)}
        </span>
      </td>
      <td className="n big">{pct(r.onTime, r.runs)}%</td>
      <td className="n muted wide-only">{minutes(r.average)}</td>
    </tr>
  );
}
