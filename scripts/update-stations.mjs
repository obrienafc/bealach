// Builds data/station-info.json: what each station has (toilets, Wi-Fi,
// step-free access and so on) and a photo, keyed by Irish Rail station code.
//
// Facilities come from the "General Information" table on each station's page
// at irishrail.ie, reduced to yes/no facts; we don't copy Irish Rail's text or
// images (its terms of use forbid reproducing them), and the app links to the
// station's page for the details. Photos come from Wikimedia Commons, through
// Wikidata (any railway station in Ireland with an image, matched by
// position), with the author and licence for the credit line.
//
// Run by hand now and then: `node scripts/update-stations.mjs`. It fetches
// about 150 pages, one a second.
import fs from 'node:fs';

const OUT = 'data/station-info.json';
const UA = 'Bealach station snapshot (https://github.com/obrienafc/bealach)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (url, type = 'text') => {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: type === 'json' ? 'application/json' : 'text/html' } });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return type === 'json' ? res.json() : res.text();
};
const text = (html) =>
  html
    // Keep paragraph and list breaks, so separate sentences stay separate.
    .replace(/<\/(p|li|h\d)>|<br\s*\/?>/gi, '. ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/\u200b/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(\s*\.){2,}/g, '.')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .trim();
const fold = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** "Yes, ..." -> true, "No ..." -> false, else null. */
const yes = (t) => (t == null ? null : /^yes\b/i.test(t) ? true : /^(no|none|not)\b/i.test(t) ? false : null);

function facts(rows) {
  // An empty cell says nothing either way.
  const r = (label) => rows.get(label.toLowerCase()) || null;
  const refresh = r('Refreshments');
  const carPark = r('Car Park Details');
  const bikes = r('Bikes');
  const waiting = r('Enclosed Waiting Room');
  const platform = r('Platform Access');

  // Step-free: each part of the platform access text that names a way in is
  // step-free if it offers level access, a lift or a ramp.
  let stepFree = null;
  if (platform) {
    const parts = platform.split(/[.;\n]/).map((p) => p.trim()).filter((p) => /access|platform|lift|ramp|stair|step|bridge/i.test(p));
    const ok = parts.filter((p) => /level|lift|ramp|step[- ]free/i.test(p) && !/no (lift|ramp|level)/i.test(p));
    if (parts.length) stepFree = ok.length === parts.length ? true : ok.length ? 'some' : false;
  }
  return {
    toilet: yes(r('Toilets')),
    accessibleToilet: yes(r('Accessible toilet')),
    waitingRoom: waiting == null ? null : yes(waiting) ?? !/^no\b/i.test(waiting),
    wifi: yes(r('Wi-Fi & Internet Access')),
    charging: yes(r('Phone Charging')),
    food:
      refresh == null || /^(no|none|n\/a)\b/i.test(refresh)
        ? refresh == null
          ? null
          : false
        : /^vending machines?\.?$/i.test(refresh)
          ? 'some'
          : true,
    atm: yes(r('ATM')),
    ticketMachine: yes(r('Ticket Vending Machine(s)')),
    stepFree,
    carPark: carPark == null ? null : /^no\b|no (car park|parking)/i.test(carPark) ? false : true,
    bikeParking: bikes == null ? null : /^no\b/i.test(bikes) ? false : /bike|bicycle|cycle|stand|rack|locker/i.test(bikes) ? true : null,
  };
}

const stations = JSON.parse(fs.readFileSync('data/stations.json', 'utf8'));
const byName = new Map();
for (const s of stations) for (const n of [s[1], ...(s[4] ?? [])]) byName.set(fold(n), s[0]);

const list = await get('https://www.irishrail.ie/en-ie/travel-information/find-a-station');
const slugs = [...new Set([...list.matchAll(/\/en-ie\/station\/([a-z0-9-]+)/g)].map((m) => m[1]))];
console.log(`${slugs.length} station pages`);

const info = {};
const unmatched = [];
for (const slug of slugs) {
  try {
    const html = await get(`https://www.irishrail.ie/en-ie/station/${slug}`);
    const name = text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? slug);
    const rows = new Map();
    for (const m of html.matchAll(/<tr[^>]*>\s*<th[^>]*>([\s\S]*?)<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/g)) {
      rows.set(text(m[1]).toLowerCase(), text(m[2]));
    }
    const code = byName.get(fold(name)) ?? byName.get(fold(slug.replace(/-/g, ' ')));
    if (!code) unmatched.push(`${slug} (${name})`);
    else info[code] = { slug, facts: facts(rows) };
  } catch (err) {
    console.warn(`${slug}: ${err.message}`);
  }
  await sleep(1000);
}
if (unmatched.length) console.warn(`No station code for: ${unmatched.join(', ')}`);

// Photos: railway stations in Ireland on Wikidata with an image, matched to
// our stations by position (within 400 m).
const sparql = `SELECT ?item ?image ?coord WHERE {
  ?item wdt:P31/wdt:P279* wd:Q55488; wdt:P17 wd:Q27; wdt:P18 ?image; wdt:P625 ?coord.
}`;
const wd = await get(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`, 'json');
const candidates = wd.results.bindings.map((b) => {
  const [lon, lat] = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value).slice(1).map(Number);
  return { file: decodeURIComponent(b.image.value.split('/').pop()), lat, lon };
});
const metres = (a, b) => {
  const k = Math.PI / 180;
  const x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  return Math.hypot(x, (b.lat - a.lat) * k) * 6_371_000;
};
const files = {};
for (const s of stations) {
  if (!info[s[0]]) continue;
  let best;
  for (const c of candidates) {
    const d = metres({ lat: s[2], lon: s[3] }, c);
    if (d < 400 && (!best || d < best.d)) best = { ...c, d };
  }
  if (best) files[s[0]] = best.file;
}

// Author, licence and a 960px thumbnail for each file, 40 at a time.
const meta = {};
const names = [...new Set(Object.values(files))];
for (let i = 0; i < names.length; i += 40) {
  const q = new URLSearchParams({
    action: 'query',
    format: 'json',
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '960',
    iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist',
    titles: names.slice(i, i + 40).map((n) => `File:${n}`).join('|'),
  });
  const d = await get(`https://commons.wikimedia.org/w/api.php?${q}`, 'json');
  const normal = new Map((d.query.normalized ?? []).map((n) => [n.to, n.from]));
  for (const p of Object.values(d.query.pages)) {
    const ii = p.imageinfo?.[0];
    if (!ii) continue;
    const m = ii.extmetadata ?? {};
    const license = m.LicenseShortName?.value;
    // Only free licences that allow reuse with credit.
    if (!license || !/^(CC0|CC BY|Public domain|PD)/i.test(license)) continue;
    const key = (normal.get(p.title) ?? p.title).replace(/^File:/, '');
    meta[key.replace(/_/g, ' ')] = {
      src: ii.thumburl,
      credit: text(m.Artist?.value ?? 'Unknown').slice(0, 80),
      license,
      licenseUrl: m.LicenseUrl?.value ?? null,
      source: ii.descriptionurl,
    };
  }
  await sleep(500);
}
let photos = 0;
for (const [code, file] of Object.entries(files)) {
  const m = meta[file.replace(/_/g, ' ')];
  if (m) (info[code].photo = m), photos++;
}

const sorted = Object.fromEntries(Object.entries(info).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), stations: sorted }) + '\n');
console.log(`Wrote ${Object.keys(sorted).length} stations, ${photos} with photos, to ${OUT}`);
