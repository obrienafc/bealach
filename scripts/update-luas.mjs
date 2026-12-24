// Saves the Luas stops (code, name, line, position) to data/luas-stops.json
// from TII's Luas forecast service. Run by hand when a stop opens:
//   node scripts/update-luas.mjs
import { writeFile } from 'node:fs/promises';

const res = await fetch('https://luasforecasts.rpa.ie/xml/get.ashx?action=stops&encrypt=false');
if (!res.ok) throw new Error(`Luas forecasts returned ${res.status}`);
const xml = await res.text();
const decode = (s) => s.replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&');
const stops = [];
for (const [, line, body] of xml.matchAll(/<line name="Luas (\w+) Line">([\s\S]*?)<\/line>/g)) {
  for (const [, attrs, name] of body.matchAll(/<stop ([^>]*)>([^<]*)<\/stop>/g)) {
    const a = Object.fromEntries([...attrs.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    stops.push([a.abrev, decode(name).trim(), line, Number(Number(a.lat).toFixed(5)), Number(Number(a.long).toFixed(5))]);
  }
}
if (stops.length < 60) throw new Error(`Only ${stops.length} stops; not saving.`);
await writeFile('data/luas-stops.json', `[\n${stops.map((s) => `  ${JSON.stringify(s)}`).join(',\n')}\n]\n`);
console.log(`Saved ${stops.length} Luas stops.`);
