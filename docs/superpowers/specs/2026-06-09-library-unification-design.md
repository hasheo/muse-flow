# Library Unification — Design

- Date: 2026-06-09
- Status: Approved (pending spec review)
- Author: brainstormed with Claude
- Branch: implemented on `feat/category-quiz-mode` (the same branch/PR as Category Quiz Mode — kept to one branch per the owner's request to minimize branch dependency). Modifies `src/lib/category-catalog.ts` from that work.

## 1. Goal & context

muse-flow currently has **two parallel track systems**:
- `PlaylistTrack` — created whenever a user adds any YouTube search result to a playlist. Denormalized, no categorization. Feeds the **player** + **playlist quizzes**.
- `CatalogTrack` — admin-curated, categorized (`category`/`genre`/`country`/`year`), deduped by `youtubeVideoId`. Feeds **Survival** + **Category** mode.

This split means user playlists can't carry categorization and there's no single library. **Library unification** makes `CatalogTrack` the one canonical, categorizable, playable, quizzable library, while preserving users' freedom to add arbitrary YouTube tracks.

### Product decisions (locked during brainstorming)

1. **Shared pool + `source` flag.** User-added tracks join the canonical library (deduped by `youtubeVideoId`), tagged `source = "user"` vs `"admin"`. The player/playlists use any track; quizzes use categorized tracks.
2. **Quiz eligibility = `category IS NOT NULL`** (any source). A user-added track becomes quiz-eligible once it's been enriched. Because the enrichment pipeline fills `genre` (Discogs "style": J-Pop / Anime / …) but **not** the admin `category` field, **enrichment also copies the discovered genre/style into `category` when `category` is empty** — so enriched tracks satisfy this rule (admin-provided categories still win).
3. **Background enrichment.** Adding a track returns instantly; enrichment runs after the response (Next.js `after()`, reusing the existing MusicBrainz/Discogs pipeline). Failure leaves the track uncategorized and re-enrichable.
4. **Approach: additive link** (lowest risk). `CatalogTrack` becomes the canonical library; `PlaylistTrack` keeps its columns as a playback snapshot and gains a `catalogTrackId` FK. No columns dropped, no read code rewritten.

## 2. Architecture overview

```
                 ┌───────────────────────────── CatalogTrack (LIBRARY) ─────────────────────────────┐
                 │ id, title, artist, album, duration, cover, youtubeVideoId (unique),               │
                 │ category?, genre?, country?, year?, musicbrainzId?, addedById?,                    │
                 │ source: "admin" | "user"  (NEW)                                                    │
                 └───────────────▲───────────────────────────────▲──────────────────────────────────┘
                                 │ catalogTrackId (NEW, SetNull)   │ (existing reads)
                  ┌──────────────┴─────────────┐        ┌─────────┴───────────────┐
                  │ PlaylistTrack (snapshot +   │        │ Survival / Category     │
                  │ link) → player + playlist   │        │ quizzes (eligibleWhere) │
                  │ quizzes                     │        └─────────────────────────┘
                  └─────────────────────────────┘
Add track ─▶ getOrCreateLibraryTrack(byYtVideoId) ─▶ link PlaylistTrack.catalogTrackId
          └─(after response)─▶ enrichCatalogTrack() best-effort  (only if newly created & uncategorized)
```

## 3. Data model (additive only)

`CatalogTrack`:
```prisma
source String @default("admin")   // "admin" | "user"
```
Existing rows default to `"admin"`. Keep `@@unique([youtubeVideoId])` and `addedById`. No new index on `source` (YAGNI — add only if a source-filtered query appears). Add back-reference: `playlistTracks PlaylistTrack[]`.

`PlaylistTrack` (keep ALL existing columns as a playback snapshot; add the link):
```prisma
catalogTrackId String?
catalogTrack   CatalogTrack? @relation(fields: [catalogTrackId], references: [id], onDelete: SetNull)

@@index([catalogTrackId])
```
`onDelete: SetNull`: if a library row is ever removed, the playlist keeps its snapshot (playback still works) and just loses the link.

## 4. Track-add flow (`POST /api/playlists/[id]/tracks`)

New helper (e.g. `src/lib/library.ts`) `getOrCreateLibraryTrack(input)`:
- `input`: `{ youtubeVideoId, title, artist, album, duration, cover, userId }`.
- `findUnique({ where: { youtubeVideoId } })`; if found, return `{ track, created: false }` (do NOT overwrite admin categorization).
- If missing, `create` with `source:"user"`, `addedById: userId`, snapshot metadata, categorization fields `null`. Catch the unique-constraint race (P2002) → re-`findUnique` and return `{ track, created: false }`.
- Return `{ track, created }`.

In the route's `POST`:
1. After the existing validation, call `getOrCreateLibraryTrack(...)`.
2. The existing `PlaylistTrack` upsert is unchanged except it also sets `catalogTrackId: library.track.id`.
3. If `created === true` and the library row has no `category`, schedule enrichment after the response:
   ```ts
   import { after } from "next/server";
   after(() => enrichCatalogTrack(library.track.id));
   ```
   `enrichCatalogTrack` is best-effort (try/catch, never throws into the response path).
   **Fallback:** if the deploy target can't run post-response work, fall back to a synchronous best-effort call with a short timeout (the implementation plan will confirm `after()` availability and choose).

`DELETE`/`PATCH` (remove/reorder) are unchanged.

## 5. Quiz eligibility — `eligibleWhere`

Define once (e.g. in `src/lib/library.ts`):
```ts
export const eligibleWhere = { category: { not: null } } as const;
```
Apply it:
- **Survival** (`src/lib/survival-catalog.ts`, `src/lib/survival-session.ts`, `POST /api/quiz/survival/start`, `POST /api/quiz/survival/next`, `src/components/quiz/survival-play-view.tsx`):
  - Apply `eligibleWhere` so Survival draws from categorized tracks. **Behavior change:** Survival no longer uses uncategorized tracks (it previously used the whole catalog); intentional now that the catalog includes raw user adds.
  - **Optional category selection.** Survival setup gains a category chooser (populated from the category facets), defaulting to **“All categories.”** With no category selected (the default), Survival spans **all categories** — the full `eligibleWhere` pool. With a category selected, Survival is restricted to that category. The chosen category is carried in the **survival session token** so each `next` round stays in the same scope; `next` applies the same filter when picking the next track and its distractors. No schema change (the category lives in the signed token + the start request).
- **Category** (`src/lib/category-catalog.ts`): merge into `countMatching`, `pickRandomCatalogTracks`, and `getCategoryFacets` so a loose/empty filter still only surfaces categorized tracks, and the genre/country facet chips reflect only eligible tracks. (`buildCatalogWhere` stays pure; merge `eligibleWhere` at the call sites in `category-catalog.ts`, not inside `category-filter.ts`, to keep the filter builder client-safe and unchanged.)

## 6. Migration & backfill

- **Schema migration** (`prisma/migrations/<ts>_unify_library/migration.sql`): additive — add `CatalogTrack.source` (default `'admin'`), add `PlaylistTrack.catalogTrackId` + index + FK (`ON DELETE SET NULL`). No data loss. Generate via `prisma migrate dev` on a real DB, or hand-write per the established pattern when no DB is available (then `prisma generate`).
- **Data backfill** — idempotent script `prisma/backfill-library.ts` (run via `tsx`, exposed as `npm run db:backfill-library`):
  - For each `PlaylistTrack` with `catalogTrackId IS NULL` and a non-empty `youtubeVideoId`: upsert a `CatalogTrack` by `youtubeVideoId` (create with `source:"user"` + snapshot metadata + `addedById` from the playlist track if available), then set `PlaylistTrack.catalogTrackId`.
  - Dedupe: existing admin rows are reused (don't duplicate). Already-linked rows are skipped (idempotent; safe to re-run).
  - Logs a summary (created / linked / skipped counts).
  - Run once after `npm run db:migrate:deploy`.
- The app works correctly before the backfill runs (snapshot columns intact); the backfill only adds links + makes existing user tracks quiz-eligible once enriched.

## 7. Enrichment reuse — `enrichCatalogTrack(catalogTrackId)`

New function in `src/lib/catalog-enrichment.ts`:
1. Load the track (`title`, `artist`, current `category`/`genre`/`country`/`year`/`musicbrainzId`).
2. Call the existing `enrichTrackMetadata(title, artist)` (from `src/lib/metadata-enrichment.ts`), which returns `{ year, country, genre, musicbrainzId, confidence, sources }`.
3. Fill **only currently-null** fields: `year ??= result.year`, `country ??= result.country`, `genre ??= result.genre`, `musicbrainzId ??= result.musicbrainzId`, and — the eligibility fix — **`category ??= result.genre`** (the genre/style is the J-Pop/Anime "vibe"), so the `category IS NOT NULL` rule is satisfied by enrichment. Admin-provided (non-null) values are never overwritten.
4. Update the row only if something changed; best-effort (try/catch, never throws). The MusicBrainz/Discogs timeouts live inside `enrichTrackMetadata`.

Called by:
- the background `after()` hook on user adds, and
- the admin import, refactored to **create the row (with admin overrides) → `enrichCatalogTrack(id)`** when `enrich` is true (replacing its current enrich-then-create flow). Minor, intentional admin behavior change: admin tracks left without a category now get one auto-derived from genre (an admin-provided category still wins). No duplicated enrichment logic.

## 8. Out of scope (YAGNI)

- Surfacing genre/category badges in the playlist/player UI (data is now linked; displaying it is a separate UI task).
- Any player changes; collaborative-playlist changes.
- A `source` index (add only if/when a source-filtered query is needed).
- Re-enriching tracks that already have a category; backfilling enrichment for historical user tracks beyond linking them (an admin can run the existing enrich endpoint).
- Per-category Survival leaderboards (the optional Survival category filter changes the question pool, but the Survival leaderboard stays global by difficulty/answerMode for now).

## 9. Testing

Unit (vitest):
- `getOrCreateLibraryTrack`: creates with `source:"user"` when missing; reuses existing (no categorization overwrite); handles the P2002 race; returns the `created` flag. (mocked db)
- `eligibleWhere` applied: survival selection/distractors and category count/select/facets exclude `category: null`. (mocked db)
- Survival optional category: selection restricts to the chosen category; no category → all categories (eligible pool); the category round-trips through the survival token and is applied in `next`. (mocked db + token unit test)
- `enrichCatalogTrack`: fills only null fields; sets `category` from genre/style when category is empty; never overwrites admin-provided non-null values; no-throw on failure. (mocked enrichment + db)
- `backfill-library` core function: links unlinked tracks, reuses admin rows, idempotent skip. (mocked db)

Route (vitest):
- `POST /tracks`: sets `catalogTrackId`; triggers enrichment only when a new uncategorized library row is created (mock `after()` + `enrichCatalogTrack`); existing behavior preserved. Update existing track-add tests.

Migration: additive SQL reviewed; backfill script logic tested as a pure function.

## 10. File inventory

New:
- `prisma/migrations/<ts>_unify_library/migration.sql`
- `prisma/backfill-library.ts` (+ `db:backfill-library` script in `package.json`)
- `src/lib/library.ts` (`getOrCreateLibraryTrack`, `eligibleWhere`)
- `src/lib/catalog-enrichment.ts` (`enrichCatalogTrack`) — or co-locate with `metadata-enrichment.ts`
- tests in `src/lib/__tests__/` and updates under `src/app/api/playlists/[id]/tracks/__tests__/`

Modified:
- `prisma/schema.prisma` (`CatalogTrack.source` + back-ref; `PlaylistTrack.catalogTrackId` + index + FK)
- `src/app/api/playlists/[id]/tracks/route.ts` (link + background enrichment)
- `src/lib/survival-catalog.ts` (apply `eligibleWhere`; accept an optional category filter)
- `src/lib/survival-session.ts` (carry the optional category in the token payload)
- `src/app/api/quiz/survival/start/route.ts` (accept optional category; default = all categories)
- `src/app/api/quiz/survival/next/route.ts` (apply the token's category when picking the next track + distractors)
- `src/components/quiz/survival-play-view.tsx` (category chooser in setup, default "All categories")
- `src/lib/category-catalog.ts` (apply `eligibleWhere` to count/select/facets)
- `src/app/api/admin/catalog/import/route.ts` (refactor to use `enrichCatalogTrack`; no behavior change)
- `package.json` (backfill script)

## 11. Risks & rollout

- Additive migration is safe (no drops). Backfill is idempotent and runs post-deploy; the app is correct before it runs.
- `after()` availability depends on the deploy target → documented synchronous best-effort fallback.
- Survival eligibility change (now requires `category IS NOT NULL`) is intentional and noted.
- Enrichment adds external-API load on user adds (post-response, best-effort, rate-limited) — acceptable; failures are non-fatal.
