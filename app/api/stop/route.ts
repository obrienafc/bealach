import type { NextRequest } from 'next/server';
import { stopBoard, StopError } from '@/lib/stops';

export const dynamic = 'force-dynamic';

// /api/stop?id=1358: the next buses from one stop, by stop number or GTFS ID.
export async function GET(request: NextRequest) {
  const id = (request.nextUrl.searchParams.get('id') ?? '').trim().slice(0, 40);
  try {
    return Response.json(await stopBoard(id), {
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=20, stale-while-revalidate=60' },
    });
  } catch (err) {
    const status = err instanceof StopError ? err.status : 500;
    if (status === 500) console.error(err);
    return Response.json({ error: status === 500 ? 'Couldn’t load this stop. Retrying shortly.' : (err as Error).message }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
