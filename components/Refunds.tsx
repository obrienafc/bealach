'use client';

import { Check, Copy, ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import stationsJson from '@/data/stations.json';
import { CHARTER_URL, CLAIM_URL, REFUND_AFTER, refund, type Run } from '@/lib/insights';
import type { Station } from '@/lib/journeys';
import { STROKE } from './icons';
import { StationPicker } from './StationPicker';
import { useJson } from './useJson';

const STATIONS = stationsJson as unknown as Station[];
const BY_CODE = new Map(STATIONS.map((s) => [s[0], s]));
const FIRST_DAY = '2026-12-19';

const irishToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date());
const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Find the train you took, see how late Irish Rail says it was, and what that's worth. */
export function Refunds() {
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [date, setDate] = useState('');
  const [picked, setPicked] = useState<string | null>(null);

  // From the link (a late train's card links here with its details filled in).
  useEffect(() => {
    const p = new URLSearchParams(location.search);
    const [f, t] = ['from', 'to'].map((k) => p.get(k)?.toUpperCase() ?? '');
    if (BY_CODE.has(f)) setFrom(f);
    if (BY_CODE.has(t)) setTo(t);
    const d = p.get('date') ?? '';
    setDate(/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : irishToday());
    setPicked(p.get('code'));
  }, []);

  const ready = from && to && from !== to && date;
  const { data, error } = useJson<Run[]>(ready ? `/api/runs?from=${from}&to=${to}&date=${date}` : null);

  return (
    <>
      <div className="form">
        <StationPicker label="From" stations={STATIONS} value={from ? (BY_CODE.get(from) ?? null) : null} onChange={(c) => (setFrom(c), setPicked(null))} placeholder="Station" />
        <StationPicker label="To" stations={STATIONS} value={to ? (BY_CODE.get(to) ?? null) : null} onChange={(c) => (setTo(c), setPicked(null))} placeholder="Station" />
        <label className="date">
          <span className="picker-label">Date</span>
          <input type="date" value={date} min={FIRST_DAY} max={date ? irishToday() : undefined} onChange={(e) => (setDate(e.target.value), setPicked(null))} />
        </label>
      </div>

      {picked && ready ? (
        <Evidence key={`${picked}${date}${from}${to}`} code={picked} date={date} from={from} to={to} onBack={() => setPicked(null)} />
      ) : !ready ? (
        <p className="muted">Choose the stations you travelled between and the date.</p>
      ) : error ? (
        <p className="muted">{error}</p>
      ) : !data ? (
        <p className="muted">Finding that day’s trains…</p>
      ) : data.length === 0 ? (
        <p className="muted">Bealach has no trains recorded between those stations that day. Trains appear once they’ve finished their journey.</p>
      ) : (
        <>
          <h2 className="list-label">Which train were you on?</h2>
          <ul className="runs">
            {data.map((r) => (
              <li key={r.code}>
                <button className="row" onClick={() => setPicked(r.code)}>
                  <strong className="run-time">{r.depart}</strong>
                  <span className="row-main">
                    <span className="row-title">Due {r.arrive}</span>
                    <span className="muted">{r.arrived ? `Arrived ${r.arrived}` : 'Arrival not recorded yet. Select to check'}</span>
                  </span>
                  <span className={`delay ${(r.late ?? 0) >= REFUND_AFTER ? 'late' : ''}`}>
                    {r.late === null ? '' : r.late <= 0 ? 'On time' : `${r.late} min late`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <section className="notes" aria-labelledby="rules">
        <h2 id="rules">What you can claim</h2>
        <div className="table-wrap">
          <table className="rank">
            <thead>
              <tr>
                <th scope="col">Arriving late by</th>
                <th scope="col">Intercity single or return</th>
                <th scope="col">Weekly, monthly or annual</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>60 to 119 min</td>
                <td>25% in cash or 50% in vouchers, of the single journey</td>
                <td>25% of that day’s share, in cash</td>
              </tr>
              <tr>
                <td>120 min or more</td>
                <td>50% in cash or 100% in vouchers, of the single journey</td>
                <td>50% of that day’s share, in cash</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          From <a href={CHARTER_URL}>Irish Rail’s Passenger’s Charter</a>, read on 23 December 2026. It doesn’t say what applies to DART and Commuter
          singles or Leap fares, so ask when you claim. If your train was cancelled or left an hour late and you didn’t travel, the charter offers a
          full refund instead.
        </p>
        <p>Bealach shows you the evidence. Irish Rail decides the claim, and you send it yourself.</p>
      </section>
    </>
  );
}

function Evidence({ code, date, from, to, onBack }: { code: string; date: string; from: string; to: string; onBack: () => void }) {
  const { data: r, error, retry } = useJson<Run>(`/api/run?code=${encodeURIComponent(code)}&date=${date}&from=${from}&to=${to}`);
  const [copied, setCopied] = useState(false);
  const back = (
    <button className="link" onClick={onBack}>
      Choose another train
    </button>
  );
  if (error)
    return (
      <div className="state">
        <p className="muted">{error}</p>
        <button className="button" onClick={retry}>
          Try again
        </button>
        {back}
      </div>
    );
  if (!r) return <p className="muted">Checking Irish Rail’s records…</p>;

  const [a, b] = [BY_CODE.get(from)?.[1], BY_CODE.get(to)?.[1]];
  const due = r.late === null ? null : refund(r.late);
  const text = [
    `Train ${r.code}, ${longDate(r.date)}`,
    `${a} to ${b}`,
    `Scheduled: left ${r.depart}, due ${r.arrive}`,
    `Actual: ${r.left ? `left ${r.left}, ` : ''}arrived ${r.arrived}`,
    `Delay on arrival: ${r.late} minutes`,
    `Source: Irish Rail real-time data (getTrainMovementsXML, train ${r.code})`,
  ].join('\n');

  return (
    <section className="evidence" aria-live="polite">
      <p className="muted">
        {r.depart} {a} to {b}, {longDate(r.date)}
      </p>
      <p className="figure">
        <strong>{r.late === null ? 'No arrival time' : r.late <= 0 ? 'On time' : `${r.late} min late`}</strong>
        <span className="muted">
          {r.late === null
            ? 'Irish Rail didn’t report when this train got there. You can still claim: say when you arrived.'
            : `Due at ${b} at ${r.arrive}, arrived ${r.arrived}`}
        </span>
      </p>
      {due ? (
        <>
          <p>
            You may be owed <strong>{due.cash}% in cash</strong> or <strong>{due.vouchers}% in vouchers</strong> on an Intercity single or return, or{' '}
            {due.season}% of the day’s cost on a season ticket.
          </p>
          <pre className="claim">{text}</pre>
          <div className="actions">
            <button
              className="button"
              onClick={() =>
                navigator.clipboard.writeText(text).then(
                  () => setCopied(true),
                  () => setCopied(false),
                )
              }
            >
              {copied ? <Check size={16} strokeWidth={STROKE} aria-hidden /> : <Copy size={16} strokeWidth={STROKE} aria-hidden />}
              {copied ? 'Copied' : 'Copy details'}
            </button>
            <a className="button" href={CLAIM_URL} target="_blank" rel="noreferrer">
              Claim on the TFI form <ExternalLink size={14} strokeWidth={STROKE} aria-hidden />
            </a>
          </div>
          <p className="muted">Have your ticket or booking reference ready.</p>
        </>
      ) : (
        r.late !== null && <p>Refunds start at {REFUND_AFTER} minutes late, so this train doesn’t qualify.</p>
      )}
      {back}
    </section>
  );
}
