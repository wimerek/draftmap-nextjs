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
import './load-env';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { VALID_DRAFT_YEARS, isPreDraft } from '../lib/draftYears';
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
  const preDraftSearch: Record<string, unknown>[] = [];
  for (const year of VALID_DRAFT_YEARS) {
    const players = await computePlayers(year);
    if (players.length < CLASS_ROW_FLOOR) {
      throw new Error(`[draft-data] ${year}: ${players.length} players (floor ${CLASS_ROW_FLOOR}) — refusing to write`);
    }
    if (isPreDraft(year)) {
      for (const p of players) {
        const { player_id, name, pos, draft_year, rd, rd_drafted, school, pick_drafted, rank, team_drafted, drafted } = p;
        preDraftSearch.push({ player_id, name, pos, draft_year, rd, rd_drafted, school, pick_drafted, rank, team_drafted, drafted });
      }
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
  // The pre-draft class goes into the served copy only, never the committed index.
  const index = (JSON.parse(readFileSync(join(__dirname, '..', 'data', 'search-index.json'), 'utf8')) as Array<{ draft_year: number }>)
    .filter((e) => !isPreDraft(e.draft_year));
  writeFileSync(join(DATA, 'search-index.json'), JSON.stringify([...index, ...preDraftSearch]), 'utf8');
}

main().catch((e) => { console.error(e); process.exit(1); });
