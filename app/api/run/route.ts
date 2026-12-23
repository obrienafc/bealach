import type { NextRequest } from 'next/server';
import { answer } from '@/lib/apiError';
import { oneRun } from '@/lib/runs';

export const dynamic = 'force-dynamic';

// /api/run?code=A914&date=2026-12-22&from=CNLLY&to=SLIGO: one train, from Irish Rail's own records.
export function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const [code, from, to] = ['code', 'from', 'to'].map((k) => (p.get(k) ?? '').toUpperCase());
  return answer(() => oneRun(code, p.get('date') ?? '', from, to), 'public, max-age=60, s-maxage=600');
}
