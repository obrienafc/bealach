import { alerts } from '@/lib/alerts';
import { answer } from '@/lib/apiError';

export const dynamic = 'force-dynamic';
// Missing summaries are written after the response, which can take minutes.
export const maxDuration = 300;

// /api/alerts: planned changes to trains, Luas and buses, now or in the next week.
// A partial list is kept for seconds, so one missed call to NTA doesn't hide alerts
// for 10 minutes, and one waiting on summaries for a minute, so they soon appear.
export const GET = () =>
  answer(alerts, (body) => {
    const { partial, waiting } = body as { partial?: true; waiting?: true };
    if (partial) return 'public, max-age=0, s-maxage=20';
    if (waiting) return 'public, max-age=30, s-maxage=60';
    return 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600';
  });
