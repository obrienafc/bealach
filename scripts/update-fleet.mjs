// Builds data/fleet.json: fleet number, registration, model and features for
// each bus, keyed by the vehicle ID in NTA's realtime feed.
//
// The details come from bustimes.org, whose contributors match NTA's vehicle
// IDs (its pages are /vehicles/ie-<id>) to real buses. Its data page says
// vehicle information "is available from the bustimes.org API". Run this by
// hand now and then (`node scripts/update-fleet.mjs`); the app never calls
// bustimes.org itself. Fleets change slowly, and one run is a few dozen
// requests, spaced out.
import { writeFile } from 'node:fs/promises';

const OPERATORS = {
  'ie-978': 'Dublin Bus',
  'ie-7778306': 'Go-Ahead Ireland',
  'ie-01': 'Bus Éireann',
};
const UA = 'Bealach fleet snapshot (https://github.com/obrienafc/bealach)';
const PAGE = 500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fleet = {};
for (const [noc, name] of Object.entries(OPERATORS)) {
  let url = `https://bustimes.org/api/vehicles/?operator=${noc}&limit=${PAGE}&withdrawn=false`;
  let n = 0;
  while (url) {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const page = await res.json();
    for (const v of page.results) {
      const id = /^ie-(\d+)$/.exec(v.slug)?.[1];
      if (!id || v.withdrawn) continue;
      const t = v.vehicle_type ?? {};
      fleet[id] = {
        fleet: v.fleet_code || (v.fleet_number ? String(v.fleet_number) : undefined),
        reg: v.reg || undefined,
        model: t.name || undefined,
        // 'diesel', 'hybrid', 'electric', 'hydrogen', or missing.
        fuel: t.fuel || (t.electric ? 'electric' : undefined),
        deck: t.double_decker ? 2 : t.name ? 1 : undefined,
        coach: Boolean(t.coach) || /coach/.test(t.style ?? '') || undefined,
        features: v.special_features?.length ? v.special_features : undefined,
        operator: name,
      };
      n++;
    }
    url = page.next;
    await sleep(1500);
  }
  console.log(`${name}: ${n}`);
}

const sorted = Object.fromEntries(Object.entries(fleet).sort(([a], [b]) => Number(a) - Number(b)));
await writeFile(
  new URL('../data/fleet.json', import.meta.url),
  JSON.stringify({ updated: new Date().toISOString().slice(0, 10), vehicles: sorted }) + '\n',
);
console.log(`Wrote ${Object.keys(sorted).length} buses`);
