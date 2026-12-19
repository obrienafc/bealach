import { notices } from '@/lib/notices';

export const dynamic = 'force-dynamic';

// /api/notices: trains running 10+ minutes late now, and line-wide delays.
export async function GET() {
  try {
    return Response.json(await notices(), {
      headers: { 'Cache-Control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=120' },
    });
  } catch (err) {
    console.error(err);
    return Response.json(
      { error: 'Irish Rail didn’t respond. Retrying shortly.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
