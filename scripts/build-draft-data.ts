/**
 * scripts/build-draft-data.ts
 *
 * Runs in `prebuild`, after the Sheet snapshot. Writes the chart's per-class data as static
 * files, so the browser fetches a CDN file instead of calling /api/draft (a function that
 * burned Fluid CPU on every cold request):
 *
 *   public/data/draft/<year>.json         players + verdicts, no outcome scores (fast first paint)
 *   public/data/draft/<year>-scored.json  the full payload
 *   public/data/players/<year>.json       a class's players (the /players table)
 *   public/data/search-index.json         the lean all-classes search index
 *
 * Same payload, same shape, as /api/draft?year=Y&scores=0 and /api/draft?year=Y.
 * Output is git-ignored and regenerated on every build.
 */
import { mkdirSync, writeFileSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { VALID_DRAFT_YEARS } from '../lib/draftYears';
import { computePlayers } from '../lib/sheets';
import { buildDraftPayload } from '../lib/draftPayload';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA = join(__dirname, '..', 'public', 'data');
const OUT = join(DATA, 'draft');
const PLAYERS_OUT = join(DATA, 'players');
const CLASS_ROW_FLOOR = 250;

async function main() {
  mkdirSync(OUT, { recursive: true });
  mkdirSync(PLAYERS_OUT, { recursive: true });
  for (const year of VALID_DRAFT_YEARS) {
    const players = await computePlayers(year);
    if (players.length < CLASS_ROW_FLOOR) {
      throw new Error(`[draft-data] ${year}: ${players.length} players (floor ${CLASS_ROW_FLOOR}) — refusing to write`);
    }
    writeFileSync(join(PLAYERS_OUT, `${year}.json`), JSON.stringify(players), 'utf8');
    for (const [suffix, skipScores] of [['', true], ['-scored', false]] as const) {
      const payload = await buildDraftPayload(year, players, skipScores);
      const json = JSON.stringify(payload);
      writeFileSync(join(OUT, `${year}${suffix}.json`), json, 'utf8');
      console.log(`[draft-data] ${year}${suffix}.json  ${payload.count} players  ${(Buffer.byteLength(json) / 1000).toFixed(0)} KB`);
    }
  }
  // build-search-index.ts ran just before this and refreshed data/search-index.json.
  copyFileSync(join(__dirname, '..', 'data', 'search-index.json'), join(DATA, 'search-index.json'));
}

main().catch((e) => { console.error(e); process.exit(1); });
