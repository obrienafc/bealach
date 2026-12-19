import type { NextRequest } from 'next/server';
import { searchStops, StopError } from '@/lib/stops';

// /api/stops?q=1358 or ?q=dame street: bus stops by number or name.
export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get('q') ?? '').slice(0, 60);
  try {
    return Response.json(await searchStops(q), {
      headers: { 'Cache-Control': 'public, max-age=300, s-maxage=86400' },
    });
  } catch (err) {
    const status = err instanceof StopError ? err.status : 500;
    if (status === 500) console.error(err);
    return Response.json({ error: (err as Error).message }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
