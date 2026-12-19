import 'server-only';
import fleetJson from '@/data/fleet.json';
import type { BusDetail } from './journeys';

// Fleet number, registration, model and features for each bus, keyed by the
// vehicle ID in NTA's realtime feed. A snapshot built by
// scripts/update-fleet.mjs from bustimes.org, whose contributors match those
// IDs to real buses. The ID follows the ticket machine, which now and then
// moves to another bus, so a few details will be wrong.

const FLEET = fleetJson as unknown as { updated: string; vehicles: Record<string, BusDetail> };

export const fleetUpdated = FLEET.updated;

/** `id` is NTA's vehicle ID, without the "bus:" prefix. */
export function busDetail(id: string): BusDetail | null {
  return Object.hasOwn(FLEET.vehicles, id) ? FLEET.vehicles[id] : null;
}
