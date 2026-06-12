# Catalog Discovery — Breadth (Widened Search + Playlist Search)

- Date: 2026-06-11
- Status: Approved (pending spec review)
- Author: brainstormed with Claude
- Branch: `feat/category-quiz-mode` (one branch per owner). Builds on the catalog search/import tool already there.

## 1. Goal & context

A live `catalog:search Indonesia 2000-2010 pop` run found only ~13 importable tracks. The bottleneck is **discovery breadth**, not the classifier: YouTube Music search returns ~20 results per query and the tool ran just 3 generic English queries. There are hundreds of Indonesian 2000s songs; the tool samples a thin top-of-search slice.

This adds two complementary ways to get far more, both feeding the **existing** preview→import flow:
- **(A) Widened song search** with built-in localized queries (e.g. Indonesian `lagu …`, `…2000an`) + per-year queries + a higher candidate limit.
- **(B) Playlist search** — the tool searches YouTube Music for matching *playlists* (e.g. "Lagu Indonesia 2000an"), grabs the top few, and ingests all their tracks. A single curated playlist can hold 50–200 recognizable songs. **No URLs to paste** — same args as the song search.

## 2. Locked decisions (brainstorming)

1. **(A) Built-in localized terms per country** — a small, extensible map (seed: Indonesia), plus the existing `--query` escape hatch.
2. **(B) Playlist *search*, not URL paste** — the tool finds playlists itself via `ytmusic-api`'s `searchPlaylists`, using localized decade-level queries built from the same args.
3. **(B) "Trust the playlist" mode** — ingest ALL tracks from the found playlists; tags from enrichment; the `country` arg only fills gaps; status = **ok iff a category was derived**, else low-confidence; never demoted for country/year (the playlists are human-curated).
4. **Pluggable discovery + one shared pipeline.** Both front-ends produce the same preview JSON consumed by the unchanged `catalog:import`.

## 3. Architecture

```
catalog:search          → buildSearchQueries → searchYouTubeMusic ─────────────┐
catalog:search-playlists → buildPlaylistSearchQueries → searchYouTubeMusicPlaylists
                            → take top K → fetchPlaylistTracks(each) ───────────┤→ runPreview()
                                                                                 │   dedupe(videoId + title/artist)
                                                                                 │   → drop already-in-catalog
                                                                                 │   → enrich (~1.1s each)
                                                                                 │   → classify (search | playlist mode)
                                                                                 │   → write preview JSON + table
                                                                                 └→ (human prunes) → catalog:import (unchanged)
```

- **Pure, tested helpers** stay in `src/lib/`: query builders, localization, classify, dedupe.
- **Orchestration** (db + enrichment + fs) lives in a shared `prisma/catalog-preview.ts` `runPreview()`, called by both runners (mirrors the existing untested-runner convention; logic is in the tested helpers).

## 4. (A) Widened song search + localization

### Localization map — `src/lib/catalog-localization.ts`
```ts
type CountryLocalization = {
  songTemplates: string[];     // per-year song queries; placeholders {country} {year} {decade}
  playlistTemplates: string[]; // decade-level playlist queries; placeholders {country} {decade}
};
const LOCALIZATION: Record<string, CountryLocalization> = {
  indonesia: {
    songTemplates: ["lagu {country} {year}", "lagu pop {country} {year}"],
    playlistTemplates: [
      "lagu {country} {decade}an",
      "lagu pop {country} {decade}an",
      "tembang kenangan {decade}an",
      "lagu {country} terpopuler {decade}an",
    ],
  },
};
export function localizedSongQueries(country: string, range: YearRange): string[];
export function localizedPlaylistQueries(country: string, range: YearRange): string[];
```
- Keyed by `country.toLowerCase()`. Unknown country → `[]` (generic queries still apply).
- `{year}` expands per year in range; `{decade}` → decade start (e.g. 2000). Deduped, trimmed.

### `buildSearchQueries` widening (`src/lib/catalog-search.ts`)
Generates, then dedupes:
- **Per-year generics**: `{country} songs {year}` for each year — only when the range spans **≤ 12 years**; wider ranges fall back to one **decade** query per decade.
- **Decade**: `best {country} songs {decadeStart}s`.
- **Genre**: `{country} {genre} hits` (when genre given).
- **Localized**: `localizedSongQueries(country, range)`.
- **`--query`** extras.

For Indonesia 2000–2010, ~15–20 targeted queries instead of 3.

### Limit
Default `--limit` raised from 60 → **150** in both runners (caps how many candidates get *enriched* — the ~1.1s/track step — so a full run is ~3 min; overridable).

## 5. (B) Playlist search — `prisma/catalog-search-playlists.ts`

Command: `catalog:search-playlists <country> <from>-<to> [genre] [--playlists K] [--limit N] [--out path] [--query "..."]`.

1. **`buildPlaylistSearchQueries(country, range, genre, extraQueries)`** (pure, tested) — decade-level phrases built from the localization map + generics: e.g. `lagu Indonesia 2000an`, `lagu pop Indonesia 2000an`, `tembang kenangan 2000an`, `best Indonesia songs 2000s`, `Indonesia pop 2000s playlist`, plus `--query` extras. (The year-range is used only to form decade phrases here — not to filter.)
2. For each query, `searchYouTubeMusicPlaylists(query)` (new helper over `ytmusic-api`'s `searchPlaylists`, returns `{ playlistId, name }[]`). Collect, **dedupe by `playlistId`**, take the **top `K`** (default **6**). Log the chosen playlist names so the operator sees the sources.
3. `fetchPlaylistTracks(playlistId)` (existing) for each chosen playlist → `PlaylistVideo[]` (`youtubeVideoId/title/artist/duration/cover`; no album → `""`). Combine all.
4. `runPreview(db, tracks, { country, mode: "playlist", limit, out })`.

**Trust-the-playlist tagging** (in `runPreview`, playlist mode):
- `genre`/`category` = enriched genre/style.
- `country` = enriched country **?? the `country` arg** (fallback only).
- `year` = enriched year (null if unknown — playlists aren't dated).
- status via `classifyForPlaylist(enriched)` = **`ok` iff `category` is non-null**, else `low-confidence`.

Default out path: `tmp/catalog-candidates-playlists-<country>-<from>-<to>.json`.

## 6. Shared pipeline — `prisma/catalog-preview.ts`

```ts
export async function runPreview(
  db: Pick<PrismaClient, "catalogTrack">,
  tracks: DiscoveredTrack[],          // { youtubeVideoId, title, artist, album, duration, cover }
  opts: { country: string; range?: YearRange; mode: "search" | "playlist"; limit: number; out: string },
): Promise<{ candidates: Candidate[]; out: string }>;
```
Does exactly what `catalog:search`'s `main()` does today (dedupe by videoId + title/artist, drop already-in-catalog with split counts, enrich with ~1.1s sleep, classify, write JSON + print table, zero-candidate advisory), with `mode` choosing the classifier:
- `search` → `classifyCandidate(info, range!, country)` (existing: year-in-range + category + country-match).
- `playlist` → `classifyForPlaylist(info)` (new: category present).

`prisma/catalog-search.ts` `main()` is refactored to: build widened queries → search loop → `runPreview(..., { mode: "search", range })`.

## 7. Reuse

- `fetchPlaylistTracks(playlistId)` (`src/lib/youtube-playlist.ts`) — already built (used by the admin importer). `extractPlaylistId` is no longer needed for this feature (still used elsewhere).
- New `searchYouTubeMusicPlaylists(query)` helper alongside `searchYouTubeMusic` (reuses a `ytmusic-api` singleton).
- `enrichTrackMetadata`; the pure `classifyCandidate`/`dedupeByVideoId`/`dedupeByTitleArtist`/`parseYearRange` (`src/lib/catalog-search.ts`).
- Existing `catalog:import` consumes the preview file unchanged. `.env` self-load via dotenv in each runner's `main()`.

## 8. Edge cases & limits

- Rate limits: MusicBrainz ~1 req/sec (1.1s sleep); Discogs token; `ytmusic-api` queried ~15–25× (song search) or ~6–10 playlist searches + K playlist fetches. A 150-candidate run ≈ ~3 min.
- A playlist search returning nothing for every query → clear "no playlists found" message, no DB touch.
- Combined playlist tracks can exceed `--limit`; `runPreview` caps enrichment at `--limit` (reports how many were over).
- `runPreview` is read-only on the DB (dedupe check only).
- Wide year ranges are guarded (per-decade instead of per-year) to bound query count.

## 9. Testing

Unit (vitest):
- `localizedSongQueries` / `localizedPlaylistQueries` — Indonesia map expands per-year (song) and decade (playlist) templates; unknown country → `[]`; `{decade}` → decade start.
- `buildSearchQueries` widening — per-year generics + localized song queries for a mapped country; per-decade fallback when range > 12 years; deduped.
- `buildPlaylistSearchQueries` — decade-level localized + generic phrases; deduped; `--query` appended.
- `classifyForPlaylist` — `ok` iff category present.
- (Search-mode `classifyCandidate`, dedupes, `parseYearRange` already tested.)
- The runners and `runPreview` orchestration stay untested by unit tests (I/O + network + db), consistent with the sibling scripts; verified by `tsc`/`lint` + a manual live run.

## 10. File inventory

New:
- `src/lib/catalog-localization.ts` (+ `src/lib/__tests__/catalog-localization.test.ts`)
- `prisma/catalog-preview.ts` (shared `runPreview`)
- `prisma/catalog-search-playlists.ts` (playlist-search runner)
- `searchYouTubeMusicPlaylists` added to `src/lib/youtube-music-search.ts`
- `classifyForPlaylist` + `buildPlaylistSearchQueries` added to `src/lib/catalog-search.ts` (+ tests)

Modified:
- `src/lib/catalog-search.ts` (widen `buildSearchQueries`; add `buildPlaylistSearchQueries`, `classifyForPlaylist`)
- `prisma/catalog-search.ts` (widened queries, default `--limit` 150, delegate to `runPreview`)
- `package.json` (`catalog:search-playlists` script)

## 11. Out of scope (YAGNI)

- Localization beyond seeded countries (the map is extensible; seed Indonesia).
- Changing `catalog:import` (it already inserts a reviewed file; an optional `--ok-only` filter is a possible later nicety, not now).
- Country-value normalization across the catalog (separate cleanup, noted previously).
