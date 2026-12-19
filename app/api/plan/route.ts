import type { NextRequest } from 'next/server';
import { plan, PlanError } from '@/lib/plan';

export const dynamic = 'force-dynamic';

// /api/plan?from=CNLLY&to=HWTHJ: trains from one station that call at another.
export async function GET(request: NextRequest) {
  const from = request.nextUrl.searchParams.get('from')?.toUpperCase() ?? '';
  const to = request.nextUrl.searchParams.get('to')?.toUpperCase() ?? '';
  try {
    const body = await plan(from, to);
    return Response.json(body, {
      // Shared on the CDN per station pair, like the live feeds.
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=20, stale-while-revalidate=60' },
    });
  } catch (err) {
    if (err instanceof PlanError) {
      return Response.json({ error: err.message }, { status: err.status, headers: { 'Cache-Control': 'no-store' } });
    }
    console.error(err);
    return Response.json(
      { error: 'Irish Rail didn’t respond. Retrying shortly.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
