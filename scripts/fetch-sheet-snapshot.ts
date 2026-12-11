/**
 * scripts/fetch-sheet-snapshot.ts
 *
 * Runs before every `npm run build` (the `prebuild` script). Downloads each Sheet tab the
 * site reads exactly ONCE, checks that it really is that tab, and writes it to
 * data/snapshot/<tab>.csv. The data layer (lib/sheetSource.ts) reads these files, so the
 * build makes no per-page Sheet calls and the deployed site makes none at request time.
 *
 * FAILS THE BUILD on a bad read. Google's gviz endpoint answers a throttled request with
 * HTTP 200 and a non-CSV body; shipping that would publish an empty or garbled site. A
 * failed build leaves the previous deployment serving, which is the safe outcome.
 *
 * Run:  npx tsx scripts/fetch-sheet-snapshot.ts      (needs SHEETS_SPREADSHEET_ID)
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { SNAPSHOT_TABS, sheetTabUrl, type SnapshotTab } from '../lib/sheetSource';
import { VALID_DRAFT_YEARS } from '../lib/draftYears';
import { parseCSV } from '../lib/sheets';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

/** Smallest real class (2024) has 339 rows; a class under this is a broken read. */
const CLASS_ROW_FLOOR = 250;
const ATTEMPTS = 4;

function ensureSpreadsheetId(): string {
  if (process.env.SHEETS_SPREADSHEET_ID) return process.env.SHEETS_SPREADSHEET_ID;
  let env = '';
  try { env = readFileSync(join(ROOT, '.env.local'), 'utf8'); } catch { /* fall through */ }
  for (const line of env.split('\n')) {
    const m = line.match(/^\s*SHEETS_SPREADSHEET_ID\s*=\s*(.+)\s*$/);
    if (m) return m[1].trim();
  }
  throw new Error('SHEETS_SPREADSHEET_ID not found in env or .env.local');
}

/** Required header columns per tab, and a row floor. Throws a readable message on failure. */
export function validate(tab: SnapshotTab, csv: string): number {
  const rows = parseCSV(csv) as unknown as Record<string, string>[];
  const need: Record<SnapshotTab, string[]> = {
    players: ['player_id', 'draft_year', 'name', 'pos'],
    second_contracts: ['player_id', 'contract_tier'],
    team_records: ['season', 'team'],
  };
  if (rows.length === 0) throw new Error(`${tab}: no rows`);
  const missing = need[tab].filter((h) => !(h in rows[0]));
  if (missing.length) {
    throw new Error(
      `${tab}: missing columns ${missing.join(', ')} (got ${Object.keys(rows[0]).slice(0, 6).join('|')})`,
    );
  }
  if (tab === 'players') {
    const counts = new Map<number, number>();
    for (const r of rows) {
      const y = Math.round(Number(r.draft_year));
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    for (const year of VALID_DRAFT_YEARS) {
      const n = counts.get(year) ?? 0;
      if (n < CLASS_ROW_FLOOR) {
        throw new Error(`players: ${year} has ${n} rows (floor ${CLASS_ROW_FLOOR}) — refusing a partial read`);
      }
    }
  }
  return rows.length;
}

async function fetchTab(id: string, tab: SnapshotTab): Promise<{ csv: string; rows: number }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(sheetTabUrl(id, tab));
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const csv = await res.text();
      return { csv, rows: validate(tab, csv) };
    } catch (e) {
      lastError = e;
      console.warn(`[snapshot] ${tab} attempt ${attempt}/${ATTEMPTS} failed: ${(e as Error).message}`);
      if (attempt < ATTEMPTS) await new Promise((r) => setTimeout(r, 1000 * attempt * attempt));
    }
  }
  throw new Error(`[snapshot] ${tab}: giving up after ${ATTEMPTS} attempts — ${(lastError as Error).message}`);
}

async function main() {
  const id = ensureSpreadsheetId();
  const dir = join(ROOT, 'data', 'snapshot');
  mkdirSync(dir, { recursive: true });
  // Sequential on purpose: three small requests, and gentler on Google's throttle.
  for (const tab of SNAPSHOT_TABS) {
    const { csv, rows } = await fetchTab(id, tab);
    writeFileSync(join(dir, `${tab}.csv`), csv, 'utf8');
    console.log(`[snapshot] ${tab}: ${rows} rows, ${(Buffer.byteLength(csv) / 1000).toFixed(0)} KB`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
