# Catalog Search & Import Tool — Design

- Date: 2026-06-10
- Status: Approved (pending spec review)
- Author: brainstormed with Claude
- Branch: `feat/category-quiz-mode` (one branch per the owner's preference; depends on the enrichment/library work already there — `enrichTrackMetadata`, `buildEnrichmentUpdate`, the catalog schema with `source`).

## 1. Goal & context

The admin catalog (which feeds Survival + Category quizzes) is populated either by hand or, now, from users' playlists. The owner wants to **bulk-discover tracks by a query** like `Indonesia 2000-2010`, auto-tag them, and add them to the catalog — without entering each one manually.

The hard constraint (settled during brainstorming): no single API returns "all Indonesian songs 2000–2010" *and* gives playable YouTube IDs. Playability requires a **YouTube Music video id**; accurate country/year/genre come from **MusicBrainz/Discogs**. The tool therefore **starts from YouTube Music search** (popularity-ranked → recognizable, playable songs — ideal for a quiz) and **verifies/tags via the existing enrichment pipeline**. Results are approximate and not exhaustive by design; the owner grows the catalog by running it with different angles.

## 2. Decisions (locked during brainstorming)

1. **Source = YouTube Music search**, tags from MusicBrainz/Discogs enrichment.
2. **Preview before insert** — a two-command flow with a human checkpoint.
3. **Stored tags come from enrichment** (consistent with existing catalog rows). The typed `country`/`year` drive the *search* and the *keep/flag* logic; they're only used as a *fallback* when enrichment is silent.
4. **No schema change.** Imported rows are `CatalogTrack` with `source="admin"`.

## 3. Commands

Two `tsx` scripts (consistent with `backfill-library` / `enrich-uncategorized`; both self-load `.env` via dotenv):

```
# 1) discover + preview (writes a file, touches nothing in the DB)
npm run catalog:search -- <country> <from>-<to> [genre] [--limit N] [--query "extra phrase"]...
#   e.g. npm run catalog:search -- Indonesia 2000-2010
#        npm run catalog:search -- Japan 2010-2019 anime --limit 80

# 2) import the reviewed file
npm run catalog:import -- <path-to-candidates.json>
```

Argument parsing (simple, positional + flags):
- `country` (required, string) — e.g. `Indonesia`.
- `<from>-<to>` (required) — 4-digit year range; `from <= to`.
- `genre` (optional positional) — narrows the search and is used as the category fallback.
- `--limit N` (optional, default 60) — max candidates to keep.
- `--query "…"` (optional, repeatable) — extra search phrases appended to the defaults.
- `--out <path>` (optional) — preview file path (default `tmp/catalog-candidates-<country>-<from>-<to>.json`).

## 4. Pipeline

### 4.1 Search (`catalog-search.ts`)
- Build a small set of YouTube Music queries from the inputs, e.g.:
  - `"<country> songs <from>-<to>"`
  - `"best <country> songs <decade>"` (decade label derived from the range)
  - `"<country> <genre> hits"` (when genre given)
  - plus any `--query` phrases.
- Run each via the existing `ytmusic-api` song search (the same client used by `/api/youtube/search`), collect song results `{ videoId, title, artist, album, duration, cover }`.
- **Dedupe by `videoId`** across queries; drop candidates whose `videoId` already exists in `CatalogTrack` (mark them `duplicate`, excluded from the preview's insert set).
- Cap to `--limit`.

### 4.2 Enrich + classify
- For each candidate (rate-limited ~1.1s for MusicBrainz politeness): `enrichTrackMetadata(title, artist)` → `{ year, country, genre, musicbrainzId }`.
- Derive `category` from the enriched genre/style using the shared `buildEnrichmentUpdate` rule (category = genre/style).
- Resolve stored values:
  - `year` = enriched year (fallback: null).
  - `country` = enriched country (fallback: the typed `country`).
  - `genre` = enriched genre (fallback: typed `genre` if provided).
  - `category` = enriched genre/style (fallback: typed `genre` if provided, else null).
- **Classify** each candidate (no silent dropping — the human decides):
  - `duplicate` — already in catalog (excluded from insert).
  - `ok` — enriched year is within `[from, to]` (or genre/category resolved and year unknown).
  - `low-confidence` — year unknown, year outside the range, or no category could be derived.

### 4.3 Preview
- Print a readable table: `# | status | title | artist | year | country | category`.
- Write all non-duplicate candidates to the JSON file (each entry carries the insert fields plus `status`, `enrichedCountry`, `enrichedYear` for the reviewer). **Nothing is written to the DB.**
- The owner reviews the table and **deletes unwanted entries** from the JSON before importing.

### 4.4 Import (`catalog-import.ts`)
- Read the JSON; validate each entry (zod: requires `youtubeVideoId`, `title`, `artist`, `duration`, `cover`; optional `album`, `year`, `country`, `genre`, `category`).
- Re-dedupe by `youtubeVideoId` (skip ones now present — idempotent, safe to re-run).
- Create `CatalogTrack` rows with `source="admin"` (catch P2002 → treat as duplicate).
- Report `created / skipped(duplicate) / invalid`.

## 5. Reuse

- `ytmusic-api` song search — the same integration behind `/api/youtube/search` (factor the raw search into a small reusable helper if it isn't already callable outside the route).
- `enrichTrackMetadata` + `buildEnrichmentUpdate` (`src/lib/metadata-enrichment.ts`) — the single source of truth for the category rule.
- Catalog insert shape mirrors the admin import route / `getOrCreateLibraryTrack`.
- `.env` self-loading via dotenv (`loadEnv()` in each runner), matching the other `prisma/` scripts.

## 6. Edge cases & limits

- **Rate limits:** MusicBrainz ~1 req/sec (sleep ~1.1s/candidate); Discogs token bumps its limit; `ytmusic-api` queried a handful of times per run. ~60 candidates ≈ 1–2 min.
- **Bad/empty search results:** if a query returns nothing, skip it; if all return nothing, report "no candidates."
- **No DB on the machine running search:** `catalog:search` needs the DB only for the dedupe check; if `DATABASE_URL` is missing it should error clearly (it self-loads `.env`).
- **Hand-edited JSON:** invalid/edited entries are validated on import and reported, never silently inserted.
- **`tmp/` output** is gitignored (add `tmp/` to `.gitignore` if not already).

## 7. Testing

Unit tests (vitest) for the pure logic (search + enrichment + db mocked):
- `buildSearchQueries(input)` — inputs → expected query strings (with/without genre, with `--query`).
- `classifyCandidate(enriched, range)` — returns `ok` / `low-confidence` for in-range / out-of-range / unknown-year / no-category.
- candidate dedupe (across queries + against existing catalog) — mocked client.
- `catalog-import` core — validates entries, dedupes, inserts, returns the summary (mocked client).
- Search itself (`ytmusic-api`) and `enrichTrackMetadata` are mocked.

## 8. File inventory

New:
- `prisma/catalog-search.ts` (discover → preview; exports the pure helpers + a `main()` runner)
- `prisma/catalog-import.ts` (import reviewed file; exports the core + `main()`)
- `src/lib/catalog-search.ts` — pure helpers: `buildSearchQueries`, `classifyCandidate`, candidate types (kept in `src/lib` so they're unit-testable and reusable; the `prisma/` runners orchestrate I/O)
- tests under `src/lib/__tests__/`
- `package.json` scripts: `catalog:search`, `catalog:import`
- `.gitignore`: ensure `tmp/` is ignored

Modified:
- possibly `src/lib/youtube.ts` (or a small new helper) to expose the `ytmusic-api` song search outside the API route, if not already callable.

## 9. Out of scope (YAGNI)

- Discogs-first/structured discovery.
- Normalizing existing catalog country values (e.g. "ID" vs "Indonesia") — a separate cleanup; the preview lets the owner keep new values consistent by hand for now.
- Wiring into the admin web UI (this is a CLI tool, as requested).
- Auto-insert without preview (the preview gate is the whole point).
