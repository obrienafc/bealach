import type { NextRequest } from 'next/server';
import type { StationBoard } from '@/lib/journeys';
import { STATIONS, stationTrains } from '@/lib/plan';
import { stationInfo } from '@/lib/stationInfo';

export const dynamic = 'force-dynamic';

const NAMES = new Map(STATIONS.map((s) => [s[0], s[1]]));

// /api/station?code=CNLLY: the next 90 minutes of trains at one station, with
// what the station has and a photo.
export async function GET(request: NextRequest) {
  const code = (request.nextUrl.searchParams.get('code') ?? '').toUpperCase();
  const name = NAMES.get(code);
  if (!name) {
    return Response.json({ error: `No station ${code}.` }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  const info = stationInfo(code);
  try {
    const body: StationBoard = {
      station: { code, name },
      ...info,
      trains: await stationTrains(code),
      updated: new Date().toISOString(),
    };
    return Response.json(body, { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=20, stale-while-revalidate=60' } });
  } catch (err) {
    console.error(err);
    return Response.json(
      { error: 'Irish Rail didn’t respond. Retrying shortly.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
