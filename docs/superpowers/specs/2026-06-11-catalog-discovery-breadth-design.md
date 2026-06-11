# Catalog Discovery — Breadth (Widened Search + Playlist Import)

- Date: 2026-06-11
- Status: Approved (pending spec review)
- Author: brainstormed with Claude
- Branch: `feat/category-quiz-mode` (one branch per owner). Builds on the catalog search/import tool already there.

## 1. Goal & context

A live `catalog:search Indonesia 2000-2010 pop` run found only ~13 importable tracks. The bottleneck is **discovery breadth**, not the classifier: YouTube Music search returns ~20 results per query and the tool ran just 3 generic English queries. There are hundreds of Indonesian 2000s songs; the tool samples a thin top-of-search slice.

This adds two complementary ways to get far more, both feeding the **existing** preview→import flow:
- **(A) Widened search** with built-in localized queries (e.g. Indonesian `lagu …`, `…2000an`) + per-year queries + a higher candidate limit.
- **(B) Playlist import** — paste a curated YouTube Music playlist URL (e.g. "Lagu Indonesia 2000an") and import all its tracks; a single good playlist can hold 50–200 recognizable songs.

## 2. Locked decisions (brainstorming)

1. **(A) Built-in localized terms per country** — a small, extensible map (seed: Indonesia), plus the existing `--query` escape hatch. Most automatic breadth for the countries we care about.
2. **(B) "Trust the playlist" mode** — import ALL playlist tracks; tags from enrichment; the optional `country` arg only fills gaps; status = **ok iff a category was derived**, else low-confidence; never demoted for country/year (you curated the list). No year-range arg for playlists.
3. **Pluggable discovery + one shared pipeline.** Both front-ends produce the same preview JSON consumed by the unchanged `catalog:import`.

## 3. Architecture

```
catalog:search          → widened queries → searchYouTubeMusic ─┐
catalog:import-playlist → extractPlaylistId → fetchPlaylistTracks ─┤→ runPreview()
                                                                   │   dedupe(videoId + title/artist)
                                                                   │   → drop already-in-catalog
                                                                   │   → enrich (~1.1s each)
                                                                   │   → classify (search | playlist mode)
                                                                   │   → write preview JSON + table
                                                                   └→ (human prunes) → catalog:import (unchanged)
```

- **Pure, tested helpers** stay in `src/lib/`: query building, localization, classify, dedupe.
- **Orchestration** (db + enrichment + fs) lives in a shared `prisma/catalog-preview.ts` `runPreview()`, called by both runners (mirrors the existing untested-runner convention; logic is in the tested helpers).

## 4. (A) Widened search + localization

### Localization map — `src/lib/catalog-localization.ts`
```ts
type CountryLocalization = { templates: string[] }; // placeholders: {country} {year} {decade}
const LOCALIZATION: Record<string, CountryLocalization> = {
  indonesia: {
    templates: [
      "lagu {country} {year}",          // per-year (expanded)
      "lagu pop {country} {decade}an",
      "tembang kenangan {decade}an",
      "lagu {country} terpopuler {decade}an",
    ],
  },
};
export function localizedQueries(country: string, range: YearRange): string[];
```
- Keyed by `country.toLowerCase()`. Unknown country → no localized queries (generic still apply).
- `{year}` templates expand per year in range; `{decade}` → decade start (e.g. 2000). Returns deduped, trimmed strings.

### `buildSearchQueries` widening (`src/lib/catalog-search.ts`)
Generates, then dedupes:
- **Per-year generics**: `{country} songs {year}` for each year — but only when the range spans **≤ 12 years**; for wider ranges, fall back to one **decade** query per decade to avoid an explosion of queries.
- **Decade**: `best {country} songs {decadeStart}s`.
- **Genre**: `{country} {genre} hits` (when genre given).
- **Localized**: `localizedQueries(country, range)` (per-year/decade from the map; same ≤12-year guard for the per-year template).
- **`--query`** extras.

For Indonesia 2000–2010 this yields ~15–20 targeted queries instead of 3.

### Limit
Default `--limit` raised from 60 → **150** in both runners (it caps how many candidates get *enriched* — the ~1.1s/track step — so a full run is ~3 min; overridable).

## 5. (B) Playlist import — `prisma/catalog-import-playlist.ts`

Command: `catalog:import-playlist <playlist-url-or-id> [country] [--limit N] [--out path]`.
1. `extractPlaylistId(input)` (existing); error clearly if it returns null.
2. `fetchPlaylistTracks(id)` (existing) → `PlaylistVideo[]` (`youtubeVideoId/title/artist/duration/cover`; no album → album `""`).
3. Call `runPreview(db, tracks, { country, mode: "playlist", limit, out })`.

**Trust-the-playlist tagging** (in `runPreview`, playlist mode):
- `genre`/`category` = enriched genre/style (fallback: none).
- `country` = enriched country **?? the optional `country` arg** (fallback only).
- `year` = enriched year (no assertion possible from a playlist; null if unknown).
- status via `classifyForPlaylist(enriched)` = **`ok` iff `category` is non-null**, else `low-confidence`.

Default out path: `tmp/catalog-candidates-playlist-<id>.json`.

## 6. Shared pipeline — `prisma/catalog-preview.ts`

```ts
export async function runPreview(
  db: Pick<PrismaClient, "catalogTrack">,
  tracks: DiscoveredTrack[],          // { youtubeVideoId, title, artist, album, duration, cover }
  opts: { country: string; range?: YearRange; mode: "search" | "playlist"; limit: number; out: string },
): Promise<{ candidates: Candidate[]; out: string }>;
```
Does exactly what `catalog:search`'s `main()` does today (dedupe by videoId + title/artist, drop already-in-catalog with split counts, enrich with ~1.1s sleep, classify, write JSON + print table, advisory on zero candidates), with `mode` choosing the classifier:
- `search` → `classifyCandidate(info, range!, country)` (existing: year-in-range + category + country-match).
- `playlist` → `classifyForPlaylist(info)` (new: category present).

The current `prisma/catalog-search.ts` `main()` is refactored to: build widened queries → search loop → `runPreview(..., { mode: "search", range })`.

## 7. Reuse

- `extractPlaylistId`, `fetchPlaylistTracks` (`src/lib/youtube-playlist.ts`) — already built.
- `searchYouTubeMusic` (`src/lib/youtube-music-search.ts`), `enrichTrackMetadata` (`src/lib/metadata-enrichment.ts`), the pure `classifyCandidate`/`dedupeByVideoId`/`dedupeByTitleArtist`/`parseYearRange` (`src/lib/catalog-search.ts`).
- Existing `catalog:import` consumes the preview file unchanged. `.env` self-load via dotenv in each runner's `main()`.

## 8. Edge cases & limits

- Rate limits: MusicBrainz ~1 req/sec (1.1s sleep); Discogs token; ytmusic queried ~15–25× per search run, once per playlist. A 150-candidate run ≈ ~3 min.
- Invalid playlist URL/ID → clear error, no DB touch.
- Empty playlist or all-already-cataloged → the existing zero-candidate advisory.
- `runPreview` is read-only on the DB (dedupe check only).
- Wide year ranges are guarded (per-decade instead of per-year) to bound query count.

## 9. Testing

Unit (vitest):
- `localizedQueries` — Indonesia map expands per-year + decade templates; unknown country → `[]`; `{decade}` → decade start.
- `buildSearchQueries` widening — includes per-year generics + localized queries for a mapped country; per-decade fallback when range > 12 years; deduped.
- `classifyForPlaylist` — `ok` iff category present.
- (Search-mode `classifyCandidate`, dedupes, `parseYearRange`, `extractPlaylistId` already tested.)
- Runners (`catalog-search`, `catalog-import-playlist`) and `runPreview` orchestration stay untested by unit tests (I/O + network + db), consistent with the sibling scripts; verified by `tsc`/`lint` + a manual live run.

## 10. File inventory

New:
- `src/lib/catalog-localization.ts` (+ `src/lib/__tests__/catalog-localization.test.ts`)
- `prisma/catalog-preview.ts` (shared `runPreview`)
- `prisma/catalog-import-playlist.ts`
- `classifyForPlaylist` added to `src/lib/catalog-search.ts` (+ test)

Modified:
- `src/lib/catalog-search.ts` (widen `buildSearchQueries`; add `classifyForPlaylist`)
- `prisma/catalog-search.ts` (widened queries, default `--limit` 150, delegate to `runPreview`)
- `package.json` (`catalog:import-playlist` script)

## 11. Out of scope (YAGNI)

- Localization beyond seeded countries (the map is extensible; seed Indonesia).
- Auto-discovering playlists (you paste URLs).
- Changing `catalog:import` (it already inserts a reviewed file; an optional `--ok-only` filter is a possible later nicety, not now).
- Country-value normalization across the catalog (separate cleanup, noted previously).
