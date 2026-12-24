import { alerts } from '@/lib/alerts';
import { answer } from '@/lib/apiError';

export const dynamic = 'force-dynamic';

// /api/alerts: planned changes to trains, Luas and buses, now or in the next week.
// A partial list is kept for seconds, so one missed call to NTA doesn't hide alerts for 10 minutes.
export const GET = () =>
  answer(alerts, (body) =>
    (body as { partial?: true }).partial
      ? 'public, max-age=0, s-maxage=20'
      : 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600',
  );
