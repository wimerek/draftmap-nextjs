/**
 * lib/sheetSource.ts
 *
 * Build-time snapshot of the Google Sheet tabs. SERVER-ONLY (uses fs).
 *
 * `npm run build` runs scripts/fetch-sheet-snapshot.ts first (see the `prebuild` script in
 * package.json). It downloads each tab ONCE, validates it, and writes it to
 * data/snapshot/<tab>.csv. From then on the data layer reads that file instead of calling
 * Google, so a build does not make thousands of per-page Sheet requests, and a deployed
 * site does no Sheet work at request time.
 *
 * `next dev` ignores the snapshot, so local development always sees the live Sheet.
 * If the file is missing (e.g. a plain `next start` without a prebuild), callers fall
 * back to the live fetch they used before.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Tabs the site reads from the Sheet. player_seasons is covered by outcome-scores.json. */
export const SNAPSHOT_TABS = ['players', 'second_contracts', 'team_records'] as const;
export type SnapshotTab = (typeof SNAPSHOT_TABS)[number];

export const SNAPSHOT_DIR = join('data', 'snapshot');

export function sheetTabUrl(spreadsheetId: string, tab: string): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&sheet=${tab}`;
}

/**
 * Local player rows for the pre-draft class, used until the Sheet has them. Same columns
 * as the players tab. Git-ignored: an early board is not ours to publish.
 */
export function readPreDraftFile(year: number): string | null {
  try {
    return readFileSync(join(process.cwd(), 'data', 'beta', `players-${year}.csv`), 'utf8')
      .replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

/**
 * Local season dry run: with NEXT_PUBLIC_DRYRUN_SEASON set, files in data/dryrun/ (git-ignored)
 * stand in for the team_records tab and data/outcome-scores.json. Nothing there can be
 * committed, and draftmap.app never sets the flag.
 */
export function readDryRunFile(name: 'team_records.csv' | 'outcome-scores.json'): string | null {
  if (!process.env.NEXT_PUBLIC_DRYRUN_SEASON) return null;
  // Flag on but file missing is a mistake: fail rather than show last season's numbers.
  return readFileSync(join(process.cwd(), 'data', 'dryrun', name), 'utf8');
}

const memo = new Map<SnapshotTab, string | null>();

/** CSV text for a tab from the build-time snapshot, or null when none applies. */
export function readSnapshot(tab: SnapshotTab): string | null {
  if (process.env.NODE_ENV === 'development') return null;
  if (memo.has(tab)) return memo.get(tab) ?? null;
  let text: string | null = null;
  try {
    text = readFileSync(join(process.cwd(), SNAPSHOT_DIR, `${tab}.csv`), 'utf8');
    if (text.trim().length === 0) text = null;
  } catch {
    text = null;
  }
  memo.set(tab, text);
  return text;
}
