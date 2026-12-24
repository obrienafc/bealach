import type { NextRequest } from 'next/server';
import { answer } from '@/lib/apiError';
import { reliabilityAt } from '@/lib/stops';

export const dynamic = 'force-dynamic';

// /api/reliability?id=1358: the share of each route's buses at a stop that showed up.
export function GET(request: NextRequest) {
  const id = (request.nextUrl.searchParams.get('id') ?? '').trim().slice(0, 40);
  return answer(() => reliabilityAt(id), 'public, max-age=300, s-maxage=900');
}
