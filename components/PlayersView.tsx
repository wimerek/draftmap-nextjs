"use client";

/**
 * components/PlayersView.tsx
 *
 * Client wrapper for /players. The page itself is prebuilt, so the year (?year=) and the
 * canonical slugs are resolved here in the browser instead of on a server per request.
 * Slugs are built from the same search index with the same buildSlugMap the server uses.
 */
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import PlayerList from "@/components/PlayerList";
import { VALID_DRAFT_YEARS, CURRENT_DRAFT_YEAR } from "@/lib/draftYears";
import { buildSlugMap } from "@/lib/slugs";
import { loadSearchIndex } from "@/lib/staticData";
import type { SearchIndexEntry } from "@/lib/sheets";

function resolveYear(raw: string | null): number {
  const y = parseInt(raw ?? String(CURRENT_DRAFT_YEAR), 10);
  const valid: readonly number[] = VALID_DRAFT_YEARS;
  return valid.includes(y) ? y : CURRENT_DRAFT_YEAR;
}

export default function PlayersView() {
  const year = resolveYear(useSearchParams().get("year"));
  const [index, setIndex] = useState<SearchIndexEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    loadSearchIndex<SearchIndexEntry[]>().then(setIndex).catch(() => setFailed(true));
  }, []);

  // Canonical all-years slugs for this year's rows only — a raw base slug 404s for any
  // name that collides across classes.
  const slugByPid = useMemo(() => {
    if (!index) return {};
    const all = buildSlugMap(index);
    const out: Record<string, string> = {};
    for (const e of index) {
      if (e.draft_year !== year) continue;
      const s = all.get(e.player_id);
      if (s) out[e.player_id] = s;
    }
    return out;
  }, [index, year]);

  // Hold the list until slugs are ready so links never use the wrong (base) slug, and say so
  // plainly if the index can't load rather than rendering links that would 404.
  if (failed) return <p style={{ color: "#7A5000" }}>Couldn&apos;t load the player list. Please reload the page.</p>;
  if (!index) return null;
  return <PlayerList year={year} slugByPid={slugByPid} />;
}
