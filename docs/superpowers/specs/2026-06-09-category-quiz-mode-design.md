# Category Quiz Mode — Design

- Date: 2026-06-09
- Status: Approved (pending spec review)
- Author: brainstormed with Claude

## 1. Goal & context

MuseFlow's product goal is a **quiz-first** music app: music sourced from YouTube
Music, **categorizable** (genre / category / country / year), with a secondary
music-player capability. Today the categorization fields exist on `CatalogTrack`
(indexed) and are populated by the MusicBrainz/Discogs enrichment pipeline, but
**no quiz uses them** — survival mode draws from the whole catalog ignoring all
metadata, and the "Category" game-mode card is a hard-coded `coming-soon` stub
(`quiz-modes-strip.tsx:33-40`).

This design delivers **Category Quiz Mode**: a player picks a filter (any
combination of category / genre / country / year), chooses how many songs to
play and the difficulty / answer mode, then plays a fixed-round quiz scored
against a per-filter leaderboard. It is built **entirely on the existing
`CatalogTrack`** and reuses the existing snippet-playback, scoring, distractor,
and session-token machinery.

### Music source decision (unchanged)

Search + playback stay on **YouTube Music via `ytmusic-api` → `videoId` → YouTube
IFrame** (chosen for audio quality over generic YouTube videos). Categorization
metadata continues to come from the existing MusicBrainz/Discogs enrichment.
This design does **not** change the audio source; it consumes already-enriched
catalog rows.

## 2. Locked decisions

1. **Shape:** fixed-round themed quiz (pick filter → N questions → score →
   leaderboard). Not survival-style.
2. **Filter:** full multi-axis — `category`, `genre`, `country`, and a `year`
   range, all optional and freely combined.
3. **Question count is user-chosen:** range `5 … (matched-track count)`, default
   `min(10, matched)`. Max is the number of tracks matching the filter.
4. **Leaderboard identity:** `filterKey + difficulty + answerMode + totalQuestions`.
   Everyone on a board played identical conditions, so ranking is a simple
   `score desc`. Sparse boards are expected and shown with a "Be the first!"
   empty state. (Accuracy-based ranking was rejected: it rewards lucky short
   quizzes, e.g. 5/5 outranking 48/50.)
5. **Scope:** Category mode only. The larger library unification
   (`PlaylistTrack` ↔ `CatalogTrack`) is a separate future project.

## 3. Constants

| Name | Value | Meaning |
| --- | --- | --- |
| `MIN_TRACKS_TO_START` | 5 | Minimum matched tracks required to start a quiz. |
| `MIN_QUESTIONS` | 5 | Minimum selectable question count. |
| `DEFAULT_QUESTIONS` | `min(10, matched)` | Pre-filled question count. |
| `MAX_QUESTIONS` | `matched` | Max selectable = number of matched tracks. |
| `MC_DISTRACTORS` | 3 | Wrong options per multiple-choice question (4 total). |
| `TOKEN_TTL_SECONDS` | 1800 (30 min) | Category session token lifetime. |

## 4. Data model — one additive migration

A new table is added. This is an **additive** migration (new table, no backfill,
no change to existing models) — distinct from the risky data migration the
library unification would require.

```prisma
model CategoryAttempt {
  id             String   @id @default(cuid())
  userId         String
  filterKey      String          // canonical signature; "" = all tracks
  category       String?
  genre          String?
  country        String?
  yearFrom       Int?
  yearTo         Int?
  score          Int
  totalQuestions Int
  difficulty     String
  answerMode     String
  createdAt      DateTime @default(now())
  user           User     @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([filterKey, difficulty, answerMode, totalQuestions, score])
  @@index([userId, createdAt])
}
```

Plus the back-reference on `User`:

```prisma
categoryAttempts CategoryAttempt[]
```

`QuizAttempt` was rejected for reuse because it requires a non-null `playlistId`,
which a category quiz does not have.

## 5. Filter model & canonical filter key — `src/lib/category-filter.ts`

```ts
type CategoryFilter = {
  category?: string;
  genre?: string;
  country?: string;
  yearFrom?: number;
  yearTo?: number;
};
```

- `filterSchema` (zod, `.strict()`): all fields optional; `yearFrom`/`yearTo`
  are 4-digit ints; if both present, `yearFrom <= yearTo` (refine).
- `buildFilterKey(filter): string` — deterministic, order-independent signature
  used to group leaderboards:
  - Build parts only for present fields, each `prefix:value` with value trimmed +
    lowercased: `cat:`, `gen:`, `cou:`, `yr:${from ?? ""}-${to ?? ""}`.
  - Sort parts, join with `&`. Empty filter → `""`.
  - Example: `{category:"J-Pop", country:"JP", yearFrom:1990, yearTo:1999}`
    → `"cat:j-pop&cou:jp&yr:1990-1999"`.
- `buildCatalogWhere(filter): Prisma.CatalogTrackWhereInput` — exact equality on
  `category`/`genre`/`country` (values come from the facets list, so they match
  stored values and use the existing indexes); `year: { gte, lte }` when a range
  is given. Note: a year filter excludes rows with `year = null`.

## 6. Catalog selection & distractors — `src/lib/category-catalog.ts`

Mirrors `survival-catalog.ts` but filter-aware.

- `countMatching(filter): Promise<number>` — `db.catalogTrack.count({ where })`.
- `pickRandomCatalogTracks(filter, n): Promise<CatalogQuizTrack[]>` — fetch
  matching ids (id-only select), shuffle in app (`shuffleItems`), take `n`, then
  fetch those rows with the playback `SELECT`. Guarantees distinct, uniformly
  random tracks. (Acceptable for the admin-curated catalog's size; revisit if it
  grows past ~10k rows.)
- `getDistractorPool(filter, limit = 60): Promise<{ id; title }[]>` — a pool of
  matched titles for building multiple-choice options.
- Multiple-choice options are built with the existing
  `buildMultipleChoiceOptions(track, pool)` from `quiz-utils.ts` (handles
  normalization, dedupe, padding, and shuffle). Distractors are drawn from the
  **same filtered pool** so wrong answers stay on-theme.

`CatalogQuizTrack` selects `id, title, artist, album, duration, cover,
youtubeVideoId` (same shape as `SurvivalCatalogTrack`).

## 7. Session integrity — `src/lib/category-session.ts`

Same HMAC pattern as `quiz-session.ts` / `survival-session.ts` (`typ: "CST"`,
HS256, base64url, `timingSafeEqual`, `exp` check, secret =
`QUIZ_SESSION_SECRET || NEXTAUTH_SECRET`).

Payload:

```ts
{
  uid: string;                 // user id
  trackIds: string[];          // ordered selected CatalogTrack ids (length = totalQuestions)
  filter: CategoryFilter;      // raw filter (signed, so the saved attempt is trustworthy)
  diff: string;                // difficulty
  mode: string;                // answer mode
  iat: number; exp: number; nonce: string;
}
```

Correct titles are **never** in the token. At submit, the server loads the
`CatalogTrack`s by `trackIds` and scores server-side. `totalQuestions` is
`trackIds.length`; `filterKey` is derived from `filter` at save time.

## 8. API endpoints

All require an authenticated session (401 otherwise). Errors use `apiError`
(`api-response.ts`). Writes go through `enforcePlaylistWriteRateLimit`
(`api-security.ts`) with action labels.

### `GET /api/quiz/category/facets`
Returns the available filter values so the picker only offers non-empty options.
```jsonc
{
  "categories": [{ "value": "J-Pop", "count": 42 }, ...],   // groupBy category, not null
  "genres":     [{ "value": "rock", "count": 13 }, ...],
  "countries":  [{ "value": "JP", "count": 80 }, ...],
  "years":      { "min": 1969, "max": 2025 }                // min/max of non-null year
}
```

### `GET /api/quiz/category/count?category=&genre=&country=&yearFrom=&yearTo=`
Drives the live "N tracks match" label and the question-count max.
```jsonc
{ "count": 42 }
```

### `POST /api/quiz/category/start`
Body (zod `.strict()`):
```jsonc
{ "filter": { ... }, "difficulty": "...", "answerMode": "...", "questionCount": 10 }
```
Logic:
1. Validate body; validate `MIN_QUESTIONS <= questionCount`.
2. `matched = countMatching(filter)`.
3. If `matched < MIN_TRACKS_TO_START` → `409 TOO_FEW_TRACKS`.
4. `count = min(questionCount, matched)`.
5. `tracks = pickRandomCatalogTracks(filter, count)`.
6. Per track: `snippetSeconds = getSnippetDurationSeconds(difficulty)`,
   `snippetStart = pickSnippetStart(duration, snippetSeconds)`; if MC, build
   `options` from the distractor pool.
7. Sign a category session token.

Response:
```jsonc
{
  "token": "...",
  "filter": { ... },
  "totalQuestions": 10,
  "questions": [
    { "id", "youtubeVideoId", "duration", "snippetStart", "snippetSeconds", "options"? },
    ...
  ]
}
```

### `POST /api/quiz/category/attempts`
Body: `{ "token": "...", "answers": [{ "trackId", "userAnswer" }, ...] }`.
Difficulty, answer mode, and filter are taken **from the token**, not the client.
Logic mirrors `attempts/route.ts:209-318`:
1. Verify token; check `payload.uid === session.user.id`.
2. Validate `answers` cover exactly `payload.trackIds` (count match, set equality,
   no duplicates) → `400` otherwise.
3. Load `CatalogTrack`s by `trackIds` → `trackId → title` map.
4. Score with `isQuizAnswerCorrect(userAnswer, title)`.
5. Save `CategoryAttempt` with `filterKey = buildFilterKey(payload.filter)`, the
   raw filter fields, `score`, `totalQuestions = trackIds.length`, `difficulty`,
   `answerMode`.

Response: `{ "attempt": { ... } }` (201).

### `GET /api/quiz/category/attempts?category=&genre=&country=&yearFrom=&yearTo=&difficulty=&answerMode=&totalQuestions=`
Computes `filterKey` server-side and returns the board for the exact identity:
```jsonc
{
  "leaderboard": [ { userId, userName, score, totalQuestions, createdAt }, ... ], // best per user, top 10, score desc, createdAt asc tiebreak
  "userHistory": [ ... ] // current user's recent attempts on this board
}
```
Best-per-user is achieved by ordering `score desc, createdAt asc` and de-duping by
user (same approach as `attempts/route.ts:125-144`). `getUserDisplayName` formats
names.

## 9. UI, components & routes

- **Route:** `src/app/(quiz)/quiz/category/page.tsx` — server component, gates
  auth, renders the client view. Sibling `error.tsx` mirrors existing quiz
  routes.
- **`src/components/quiz/category-play-view.tsx`** (client) — orchestrates three
  phases in one component (modeled on `survival-play-view.tsx`):
  1. **Picker:** filter selects populated from `facets`; year range inputs;
     difficulty + answer-mode selectors (reuse existing); a **Number of songs**
     control bounded `[MIN_QUESTIONS, matched]` (default `min(10, matched)`); a
     live "▣ N tracks match" indicator from `count`; Start disabled when
     `matched < MIN_TRACKS_TO_START`.
  2. **Play:** reuses `quiz-gameplay-screen.tsx` + `use-quiz-players`,
     `use-quiz-snippet-playback`, `use-quiz-timers`. Plays all N questions, then
     submits once.
  3. **Results:** score + the per-identity leaderboard + user history; "Play
     again" returns to the picker.
- Optional sub-component **`src/components/quiz/category-filter-picker.tsx`** to
  keep the picker focused/testable.
- **Modify `src/components/quiz/quiz-modes-strip.tsx`** — un-stub the category
  card: `status: "active"`, `href: "/quiz/category"`.
- **`src/lib/quiz-api.ts`** — add client fetchers: `fetchCategoryFacets`,
  `fetchCategoryCount`, `startCategoryQuiz`, `submitCategoryAttempt`,
  `fetchCategoryLeaderboard`.

## 10. Edge cases & error handling

- **Sparse pool:** `matched < MIN_TRACKS_TO_START` → Start blocked in UI +
  `409 TOO_FEW_TRACKS` server-side (defense in depth). `questionCount` capped to
  `matched`.
- **Too few distinct titles for MC:** existing `buildMultipleChoiceOptions`
  padding handles it; with `matched >= 5` there are normally enough.
- **Year filter excludes null years** — documented; facets `years` reflects only
  non-null rows.
- **Expired / invalid / tampered token** → `401`, client shows "Session expired,
  start again."
- **Answer count / coverage mismatch** → `400` (mirrors playlist quiz).
- **Empty catalog / empty facets** → clear empty state pointing to the admin
  catalog.
- **Snippet playback** reuses the existing hardened path; no new playback code.

## 11. Testing plan

Unit (vitest):
- `category-filter.test.ts` — `buildFilterKey` order-independence + normalization
  + empty filter; `buildCatalogWhere` shape; year-range refinement.
- `category-session.test.ts` — sign/verify, tamper, expiry, malformed (mirrors
  `survival-session.test.ts`).
- `category-catalog.test.ts` — `countMatching`, `pickRandomCatalogTracks`
  distinctness (mocked Prisma).
- Route tests under `src/app/api/quiz/category/**/__tests__/` — `start`
  (validation, `TOO_FEW_TRACKS`, count capping) and `attempts` (token checks,
  coverage validation, scoring) mirroring `attempts/__tests__/route.test.ts`.

E2E (Playwright):
- `e2e/quiz-category.spec.ts` — pick a filter → start → answer → results +
  leaderboard renders (mirrors `quiz.spec.ts`).

## 12. File inventory

New:
- `prisma/migrations/<ts>_add_category_attempt/migration.sql`
- `src/lib/category-filter.ts`
- `src/lib/category-catalog.ts`
- `src/lib/category-session.ts`
- `src/app/api/quiz/category/facets/route.ts`
- `src/app/api/quiz/category/count/route.ts`
- `src/app/api/quiz/category/start/route.ts`
- `src/app/api/quiz/category/attempts/route.ts`
- `src/app/(quiz)/quiz/category/page.tsx` (+ `error.tsx`)
- `src/components/quiz/category-play-view.tsx`
- `src/components/quiz/category-filter-picker.tsx`
- tests listed in §11

Modified:
- `prisma/schema.prisma` (`CategoryAttempt` + `User.categoryAttempts`)
- `src/components/quiz/quiz-modes-strip.tsx` (un-stub card)
- `src/lib/quiz-api.ts` (client fetchers)

## 13. Out of scope (YAGNI)

Library unification, survival-by-category, daily challenge, shareable result
cards, multiplayer, an admin category-management UI (existing bulk-edit covers
tagging), and accuracy-based ranking.
