import type { NextRequest } from 'next/server';
import { answer } from '@/lib/apiError';
import { arriveBy } from '@/lib/arriveBy';
import { PlanError } from '@/lib/plan';

export const dynamic = 'force-dynamic';

// /api/arrive?from=MYNTH&to=DCDRA&date=2026-12-24&by=09:00: the train to get to be there by then.
export function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const [from, to] = ['from', 'to'].map((k) => (p.get(k) ?? '').toUpperCase());
  return answer(async () => {
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p.get('date') ?? '');
    const time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(p.get('by') ?? '');
    if (!day || !time) throw new PlanError('Give a date and a time.', 400);
    return arriveBy(from, to, day.slice(1).join(''), +time[1] * 60 + +time[2]);
  }, 'public, max-age=0, s-maxage=45, stale-while-revalidate=60');
}
