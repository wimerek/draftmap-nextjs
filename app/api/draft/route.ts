/**
 * app/api/draft/route.ts
 *
 * Draft data endpoint — returns players filtered and shaped for the Draft Chart.
 * Internally calls the same Google Sheets data as /api/players, but this endpoint
 * can add chart-specific transformations (sorting, filtering, derived fields)
 * without coupling that logic to the generic players endpoint.
 *
 * GET /api/draft            → draft data for current year
 * GET /api/draft?year=X     → draft data for a specific year
 * GET /api/draft?live=1     → 60-second cache for Live Draft mode
 *
 * Outside live mode the chart reads the static files written at build time
 * (public/data/draft/, see scripts/build-draft-data.ts); this route is the live-draft
 * source and the dev-server fallback.
 */

import { NextRequest, NextResponse } from "next/server";
import { fetchPlayers, fetchPlayersFresh } from "@/lib/sheets";
import { buildDraftPayload } from "@/lib/draftPayload";

export const revalidate = 300;

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);

    const year = parseInt(searchParams.get("year") ?? "2026", 10);
    const isLive = searchParams.get("live") === "1";
    const skipScores = searchParams.get("scores") === "0";

    // Live mode reads the Sheet itself (60s cache); everything else may use the build snapshot.
    const players = isLive ? await fetchPlayersFresh(year) : await fetchPlayers(year);
    const payload = await buildDraftPayload(year, players, skipScores, isLive);

    const response = NextResponse.json(payload);

    if (isLive) {
      response.headers.set(
        "Cache-Control",
        "public, s-maxage=60, stale-while-revalidate=30"
      );
    } else {
      response.headers.set(
        "Cache-Control",
        "public, s-maxage=300, stale-while-revalidate=60"
      );
    }

    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[/api/draft] Error:", message);

    return NextResponse.json(
      { error: "Failed to fetch draft data.", detail: message },
      { status: 500 }
    );
  }
}
