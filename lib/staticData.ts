/**
 * lib/staticData.ts
 *
 * Client-side loaders for the static data files written at build time by
 * scripts/build-draft-data.ts (public/data/...). Each falls back to the equivalent API
 * route when the file is absent (the dev server never has them) or the request fails.
 * Safe to import from client components.
 */

async function staticFirst<T>(staticUrl: string, apiUrl: string): Promise<T> {
  if (process.env.NODE_ENV !== 'development') {
    try {
      const r = await fetch(staticUrl);
      if (r.ok) return (await r.json()) as T;
      console.warn(`[data] ${staticUrl} unavailable (HTTP ${r.status}); using ${apiUrl}`);
    } catch (e) {
      console.warn(`[data] ${staticUrl} failed to load; using ${apiUrl}`, e);
    }
  }
  const r = await fetch(apiUrl);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as T;
}

/** The lean all-classes search index (same payload as /api/search-index). */
export function loadSearchIndex<T>(): Promise<T> {
  return staticFirst<T>('/data/search-index.json', '/api/search-index');
}

/** One class's players (same payload as /api/players?year=). */
export function loadClassPlayers<T>(year: number): Promise<T> {
  return staticFirst<T>(`/data/players/${year}.json`, `/api/players?year=${year}`);
}
