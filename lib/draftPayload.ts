/**
 * lib/draftPayload.ts
 *
 * The chart's per-class data payload: players + outcome scores + second-contract verdicts,
 * sorted by round then rank. Shared by the /api/draft route (live draft mode) and
 * scripts/build-draft-data.ts, which writes the same payload to static files at build time.
 * SERVER-ONLY.
 */
import { fetchOutcomeScores, fetchSecondContracts, resolveVerdicts, type Player } from './sheets';

export interface DraftPayload {
  year: number;
  count: number;
  players: Player[];
  /** Resolved-class verdict join failures, surfaced by the scoreboard as "⚠ N unmatched". */
  unmatched: string[];
}

/** `players` is the class's rows, supplied by the caller so each caller picks its own source. */
export async function buildDraftPayload(
  year: number,
  players: Player[],
  skipScores: boolean,
  live = false,
): Promise<DraftPayload> {
  // Verdicts are always fetched (cheap, slug-keyed) — the resolved Act-3 field
  // (beat 3) needs the verdict payload even on the scores=0 fast path.
  const [outcomeScores, verdictMap] = await Promise.all([
    skipScores ? Promise.resolve(new Map()) : fetchOutcomeScores(),
    fetchSecondContracts({ live }),
  ]);

  // Attach outcome scores, step scores, season data, and usage (null when no data)
  const scored = players.map(p => {
    const od = outcomeScores.get(p.player_id);
    return {
      ...p,
      outcomeScore: od?.arcScore   ?? null,
      stepScores:   od?.stepScores ?? null,
      seasonData:   od?.seasonData ?? null,
      usage:        od?.usage      ?? null,
    };
  });

  // Join second-contract verdicts; collect resolved-class join failures.
  const { players: withVerdicts, unmatched } = resolveVerdicts(scored, verdictMap);

  // Sort: by round, then by rank within round (rank=0 treated as 9999)
  const sorted = [...withVerdicts].sort((a, b) => {
    const rdA = a.rd ?? 99;
    const rdB = b.rd ?? 99;
    if (rdA !== rdB) return rdA - rdB;

    const rkA = !a.rank || a.rank === 0 ? 9999 : a.rank;
    const rkB = !b.rank || b.rank === 0 ? 9999 : b.rank;
    return rkA - rkB;
  });

  return { year, count: sorted.length, players: sorted, unmatched };
}
