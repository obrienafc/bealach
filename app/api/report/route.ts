import type { NextRequest } from 'next/server';
import { answer } from '@/lib/apiError';
import { commuteSummary } from '@/lib/runs';

export const dynamic = 'force-dynamic';

// /api/report?from=MYNTH&to=CNLLY&when=morning: a commute's last seven days.
export function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const [from, to] = ['from', 'to'].map((k) => (p.get(k) ?? '').toUpperCase());
  const when = p.get('when') === 'evening' ? 'evening' : 'morning';
  return answer(() => commuteSummary(from, to, when), 'public, max-age=300, s-maxage=3600');
}
