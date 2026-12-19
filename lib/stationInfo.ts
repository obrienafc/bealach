import infoJson from '@/data/station-info.json';
import type { StationFacts, StationPhoto } from './journeys';

// Facilities and a photo for each station, from data/station-info.json, built
// by scripts/update-stations.mjs: facts from Irish Rail's station pages and
// photos from Wikimedia Commons.

type Info = { slug: string; facts: StationFacts; photo?: StationPhoto };
const INFO = infoJson as unknown as { updated: string; stations: Record<string, Info> };

export function stationInfo(code: string) {
  const i = INFO.stations[code];
  if (!i) return undefined;
  return { page: `https://www.irishrail.ie/en-ie/station/${i.slug}`, facts: i.facts, photo: i.photo };
}
