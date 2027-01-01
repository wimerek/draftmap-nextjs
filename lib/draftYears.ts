/**
 * lib/draftYears.ts
 *
 * Draft year constants — safe to import from client components.
 * Extracted from lib/sheets.ts to avoid pulling server-only dependencies
 * (fs, scoring engine) into the client bundle.
 */

/** Classes that have been drafted. Every one of these has rows in the Sheet. */
export const DRAFTED_YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016] as const;

/**
 * The class that has not been drafted yet. It is hidden unless
 * NEXT_PUBLIC_SHOW_PRE_DRAFT=1 is set at build time (today: Derek's .env.local only),
 * so nothing here appears on draftmap.app.
 */
export const PRE_DRAFT_YEAR = 2027;
export const SHOW_PRE_DRAFT = process.env.NEXT_PUBLIC_SHOW_PRE_DRAFT === '1';

export type DraftYear = (typeof DRAFTED_YEARS)[number] | typeof PRE_DRAFT_YEAR;
export const VALID_DRAFT_YEARS: readonly DraftYear[] = SHOW_PRE_DRAFT
  ? [PRE_DRAFT_YEAR, ...DRAFTED_YEARS]
  : DRAFTED_YEARS;

/** The newest DRAFTED class. A pre-draft class never takes over this role. */
export const CURRENT_DRAFT_YEAR: DraftYear = DRAFTED_YEARS[0];

export function isPreDraft(year: number): boolean {
  return year === PRE_DRAFT_YEAR;
}

/**
 * The year a first-time visitor lands on (the `/draft` redirect target) and the
 * "home" target for the reset/logo affordance. Deliberately DECOUPLED from
 * CURRENT_DRAFT_YEAR: that constant drives sitemap priority, the /players
 * default, and the chart's "newest class" logic, and must stay on the pending
 * class. The landing default points at a *resolved* class so first impressions
 * read as a finished story.
 *
 * NOTE: When this flips, update the `/draft` redirect destination in
 * next.config.mjs to match (that redirect is a JS literal and can't import this).
 */
export const DEFAULT_LANDING_YEAR: DraftYear = 2022;
