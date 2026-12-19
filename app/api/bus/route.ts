import type { NextRequest } from 'next/server';
import { busDetail, fleetUpdated } from '@/lib/fleet';

// /api/bus?id=31: fleet number, registration, model and features of one bus,
// by NTA vehicle ID. The snapshot only changes on deploy, so cache it well.
export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id') ?? '';
  const bus = /^\d{1,6}$/.test(id) ? busDetail(id) : null;
  if (!bus) {
    return Response.json({ error: 'No details for this bus.' }, { status: 404, headers: { 'Cache-Control': 'public, s-maxage=3600' } });
  }
  return Response.json(
    { ...bus, updated: fleetUpdated },
    { headers: { 'Cache-Control': 'public, max-age=3600, s-maxage=86400' } },
  );
}
