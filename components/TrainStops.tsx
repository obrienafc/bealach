'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { REFUND_AFTER } from '@/lib/insights';
import type { TrainDetail, TrainStop } from '@/lib/journeys';

const EVERY = 30_000;

/** Every stop of one train, live where it has been and estimated where it's going. */
export function TrainStops({ code }: { code: string }) {
  const [detail, setDetail] = useState<TrainDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    setDetail(null);
    setError(null);
    setAll(false);
    async function load() {
      try {
        const res = await fetch(`/api/train?code=${encodeURIComponent(code)}`, { signal: controller.signal });
        const body = (await res.json()) as TrainDetail | { error: string };
        if (stop) return;
        if ('error' in body) setError(body.error);
        else {
          setDetail(body);
          setError(null);
        }
      } catch {
        if (!stop) setError('Couldn’t load this train’s stops.');
      }
      if (!stop) timer = setTimeout(load, EVERY);
    }
    load();
    return () => {
      stop = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [code]);

  if (error && !detail) return <p className="card-note">{error}</p>;
  if (!detail) return <p className="card-note">Loading stops…</p>;

  const next = detail.stops.findIndex((s) => !s.passed);
  // Start at the stop it last left; the ones before are a tap away.
  const earlier = Math.max(0, (next < 0 ? detail.stops.length : next) - 1);
  const from = all || earlier < 2 ? 0 : earlier;
  const h = detail.history;
  const [first, end] = [detail.stops[0], detail.stops[detail.stops.length - 1]];
  const lateAtEnd = (end?.passed ? end.late : end?.estimateLate) ?? 0;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date());
  return (
    <section className="stops" aria-label={`Stops for ${code}`}>
      {detail.note && <p className="card-note row-note">{detail.note}.</p>}
      {from > 0 && (
        <button className="link" onClick={() => setAll(true)}>
          Show {from} earlier stops
        </button>
      )}
      <ol className="stop-list">
        {detail.stops.slice(from).map((s, i) => (
          <StopRow key={`${s.code}-${from + i}`} stop={s} next={from + i === next} />
        ))}
      </ol>
      {lateAtEnd >= REFUND_AFTER && (
        <p className="card-note">
          Over an hour late: <Link href={`/refunds?from=${first.code}&to=${end.code}&date=${today}&code=${code}`}>you may be owed part of the fare back</Link>.
        </p>
      )}
      <p className="card-note stops-history">
        {h && h.runs >= 3
          ? `Reached ${detail.to} within 5 min on ${h.onTime} of its last ${h.runs} recorded runs. Estimates use its usual delays.`
          : `Bealach started recording this train’s history on ${h?.since ? shortDate(h.since) : '19 Dec 2026'}. Until it has a few runs, estimates are Irish Rail’s.`}
      </p>
    </section>
  );
}

function StopRow({ stop: s, next }: { stop: TrainStop; next: boolean }) {
  const time = s.passed ? s.actual : s.estimate;
  const late = s.passed ? s.late : s.estimateLate;
  return (
    <li className="stop" data-passed={s.passed} data-next={next} data-here={s.here}>
      <span className="stop-name">
        {s.name}
        {s.usually !== null && Math.abs(s.usually) >= 1 && (
          <span className="stop-usually">
            usually {usual(s.usually)}
            {s.usuallyRuns > 1 ? ` · ${s.usuallyRuns} runs` : ''}
          </span>
        )}
      </span>
      <span className="stop-sched">{s.sched}</span>
      <span className={`stop-time ${late !== null && late >= 5 ? 'late' : ''}`}>
        {time ? (
          <>
            {!s.passed && <span aria-label="about">≈</span>}
            {time}
          </>
        ) : s.passed ? (
          <span className="muted" aria-label="passed, time not reported">–</span>
        ) : (
          ''
        )}
      </span>
    </li>
  );
}

const usual = (m: number) => (m > 0 ? `${m} min late` : `${-m} min early`);
const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' });
