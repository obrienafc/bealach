import { answer } from '@/lib/apiError';
import { league } from '@/lib/league';

export const dynamic = 'force-dynamic';

// /api/league: bus routes by share of buses that showed up, and trains by punctuality.
export const GET = () => answer(league, 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
