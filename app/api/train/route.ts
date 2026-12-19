import type { NextRequest } from 'next/server';
import { trainDetail, TrainError } from '@/lib/train';

export const dynamic = 'force-dynamic';

// /api/train?code=P768: every stop of one train, with live and estimated times.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')?.toUpperCase() ?? '';
  try {
    return Response.json(await trainDetail(code), {
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=20, stale-while-revalidate=60' },
    });
  } catch (err) {
    if (err instanceof TrainError) {
      return Response.json({ error: err.message }, { status: err.status, headers: { 'Cache-Control': 'no-store' } });
    }
    console.error(err);
    return Response.json(
      { error: 'Irish Rail didn’t respond. Retrying shortly.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
