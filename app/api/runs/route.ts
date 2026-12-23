import type { NextRequest } from 'next/server';
import { answer } from '@/lib/apiError';
import { dayRuns } from '@/lib/runs';

export const dynamic = 'force-dynamic';

// /api/runs?from=SLIGO&to=CNLLY&date=2026-12-22: that day's trains and how late each got there.
export function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const [from, to] = ['from', 'to'].map((k) => (p.get(k) ?? '').toUpperCase());
  return answer(() => dayRuns(from, to, p.get('date') ?? ''), 'public, max-age=60, s-maxage=600');
}
