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
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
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
/** Fail the build if a tab or class lost more than this share of rows since the baseline. */
const MAX_ROW_DROP = 0.10;
const BASELINE_PATH = join(ROOT, 'data', 'snapshot-baseline.json');

interface Baseline { players: Record<string, number>; second_contracts: number; team_records: number }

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

/** Row counts of a validated tab: per class for players, a single total otherwise. */
function counts(tab: SnapshotTab, csv: string): Baseline[SnapshotTab] {
  const rows = parseCSV(csv) as unknown as Record<string, string>[];
  if (tab !== 'players') return rows.length;
  const out: Record<string, number> = {};
  for (const r of rows) { const y = String(Math.round(Number(r.draft_year))); out[y] = (out[y] ?? 0) + 1; }
  return out;
}

/** Throws if this read has far fewer rows than the committed baseline (a partial read). */
export function checkAgainstBaseline(tab: SnapshotTab, csv: string, baseline: Baseline | null): void {
  if (!baseline) return;
  const now = counts(tab, csv);
  const was = baseline[tab];
  const pairs: Array<[string, number, number]> = typeof was === 'number'
    ? [[tab, now as number, was]]
    : Object.keys(was).map((y) => [`players ${y}`, (now as Record<string, number>)[y] ?? 0, (was as Record<string, number>)[y]]);
  for (const [label, n, base] of pairs) {
    if (base > 0 && n < base * (1 - MAX_ROW_DROP)) {
      throw new Error(
        `${label}: ${n} rows, down from ${base} in data/snapshot-baseline.json (more than ${MAX_ROW_DROP * 100}% drop). ` +
        `If rows were removed on purpose, run ` +
        `\`npx tsx scripts/fetch-sheet-snapshot.ts --update-baseline --accept-drop\` and commit data/snapshot-baseline.json.`,
      );
    }
  }
}

async function fetchTab(id: string, tab: SnapshotTab, baseline: Baseline | null): Promise<{ csv: string; rows: number }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetch(sheetTabUrl(id, tab));
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const csv = await res.text();
      const rows = validate(tab, csv);
      checkAgainstBaseline(tab, csv, baseline);
      return { csv, rows };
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
  const baseline: Baseline | null = existsSync(BASELINE_PATH)
    ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : null;
  const update = process.argv.includes('--update-baseline');
  const acceptDrop = process.argv.includes('--accept-drop');
  const fresh: Partial<Baseline> = {};
  // Sequential on purpose: three small requests, and gentler on Google's throttle.
  for (const tab of SNAPSHOT_TABS) {
    const { csv, rows } = await fetchTab(id, tab, acceptDrop ? null : baseline);
    (fresh as Record<string, unknown>)[tab] = counts(tab, csv);
    writeFileSync(join(dir, `${tab}.csv`), csv, 'utf8');
    console.log(`[snapshot] ${tab}: ${rows} rows, ${(Buffer.byteLength(csv) / 1000).toFixed(0)} KB`);
  }
  if (update) {
    writeFileSync(BASELINE_PATH, JSON.stringify(fresh, null, 2) + '\n', 'utf8');
    console.log(`[snapshot] wrote ${BASELINE_PATH}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
