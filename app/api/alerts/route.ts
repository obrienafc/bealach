import { alerts } from '@/lib/alerts';
import { answer } from '@/lib/apiError';

export const dynamic = 'force-dynamic';

// /api/alerts: planned changes to trains, Luas and buses, now or in the next week.
export const GET = () => answer(alerts, 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600');
