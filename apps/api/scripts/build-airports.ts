/**
 * Regenerates `src/enrichment/data/airports.json` from OurAirports' `airports.csv`, run by hand,
 * never in CI or at runtime (see the README next to the data file):
 *
 *   npx tsx apps/api/scripts/build-airports.ts <path/to/airports.csv>
 *
 * Keeps large and medium airports with an IATA code and a municipality, as
 * `IATA → [lat, lng, city, country]`, with coordinates rounded to 0.01° (about 1 km, well inside
 * the 50 km radius a hostname code is placed with). Where two airports share a code, the large one
 * wins, then the first in the file.
 */
import { readFile, writeFile } from 'node:fs/promises';

const OUTPUT = new URL('../src/enrichment/data/airports.json', import.meta.url);
const KEPT_TYPES = ['large_airport', 'medium_airport'];

/** Splits CSV text into rows of fields (RFC 4180: quoted fields, doubled quotes, commas and newlines inside quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (field !== '' || row.length > 0) rows.push([...row, field]);
  return rows;
}

const round = (degrees: number) => Math.round(degrees * 100) / 100;

const [path] = process.argv.slice(2);
if (path === undefined) throw new Error('Usage: tsx apps/api/scripts/build-airports.ts <path/to/airports.csv>');

const [header, ...rows] = parseCsv(await readFile(path, 'utf8'));
if (header === undefined) throw new Error('airports.csv is empty');
const column = (name: string) => {
  const index = header.indexOf(name);
  if (index < 0) throw new Error(`airports.csv has no ${name} column`);
  return index;
};
const [TYPE, LAT, LNG, COUNTRY, CITY, IATA] = ['type', 'latitude_deg', 'longitude_deg', 'iso_country', 'municipality', 'iata_code'].map(column);

const airports = new Map<string, { large: boolean; entry: [number, number, string, string] }>();
for (const row of rows) {
  const type = row[TYPE ?? -1] ?? '';
  const iata = (row[IATA ?? -1] ?? '').trim().toUpperCase();
  const city = (row[CITY ?? -1] ?? '').trim();
  const country = (row[COUNTRY ?? -1] ?? '').trim();
  const lat = Number(row[LAT ?? -1]);
  const lng = Number(row[LNG ?? -1]);
  if (!KEPT_TYPES.includes(type) || !/^[A-Z]{3}$/.test(iata) || city === '' || !/^[A-Z]{2}$/.test(country)) continue;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
  const large = type === 'large_airport';
  const existing = airports.get(iata);
  if (existing !== undefined && (existing.large || !large)) continue;
  airports.set(iata, { large, entry: [round(lat), round(lng), city, country] });
}

// One airport per line, sorted by code, so a regeneration diffs line by line.
const lines = [...airports.keys()].sort().map((code) => `${JSON.stringify(code)}:${JSON.stringify(airports.get(code)?.entry)}`);
await writeFile(OUTPUT, `{\n${lines.join(',\n')}\n}\n`);
console.log(`Wrote ${lines.length} airports to ${OUTPUT.pathname}`);
