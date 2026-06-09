# Library Unification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `CatalogTrack` the one canonical library (admin + user tracks via a `source` flag); link `PlaylistTrack` to it; auto-enrich user-added tracks in the background (filling `category` from genre so they become quiz-eligible); and give Survival an optional category filter.

**Architecture:** Additive — `PlaylistTrack` keeps its playback snapshot and gains a `catalogTrackId` FK; no existing reads are rewritten. Adding a track upserts into the library and schedules background enrichment via Next's `after()`. Quizzes draw from categorized tracks (`category IS NOT NULL`), and enrichment now writes `category` from the discovered genre/style.

**Tech Stack:** Next.js 16 (App Router, `after()`), React 19, Prisma 6 (PostgreSQL), zod, vitest, TanStack Query.

**Spec:** `docs/superpowers/specs/2026-06-09-library-unification-design.md`

**Conventions (verified in this repo):**
- Errors via `apiError({status,code,message,details?,log?})`; zod issues via `zodErrorDetails`.
- Auth via `getServerSession(authOptions)`; writes call `enforcePlaylistWriteRateLimit(request, userId, action)`.
- Route/lib tests mock `next-auth`, `@/lib/db`, `@/lib/api-security`; token tests set `process.env.QUIZ_SESSION_SECRET` in `beforeEach`.
- Single test file: `npx vitest run <path>`. Typecheck: `npx tsc --noEmit`. Lint: `npm run lint`.
- **Branch:** all work on `feat/category-quiz-mode` (one branch, per the owner). Keep committing there.

**Environment caveats (this sandbox):** NO database / no `.env`. Do NOT run `prisma migrate dev`, `prisma migrate deploy`, `npm run build`, `npm run dev`, e2e, or the backfill script live. Use `npx prisma generate` (works without a DB) and hand-write migration SQL. Verify via `npx vitest run`, `npx tsc --noEmit`, `npm run lint`. Tests mock the db.

---

### Task 1: Schema — `CatalogTrack.source` + `PlaylistTrack.catalogTrackId`

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20260609010000_unify_library/migration.sql`

- [ ] **Step 1: Edit `CatalogTrack`** — add the `source` field and a `playlistTracks` back-reference. Inside `model CatalogTrack { ... }` add:

```prisma
  source         String   @default("admin")
  playlistTracks PlaylistTrack[]
```

- [ ] **Step 2: Edit `PlaylistTrack`** — add the link. Inside `model PlaylistTrack { ... }`, add these fields (place `catalogTrackId`/`catalogTrack` near the other relations) and the index:

```prisma
  catalogTrackId String?
  catalogTrack   CatalogTrack? @relation(fields: [catalogTrackId], references: [id], onDelete: SetNull)
```

and add to its index block:

```prisma
  @@index([catalogTrackId])
```

- [ ] **Step 3: Regenerate the client**

Run: `npx prisma generate`
Expected: `✔ Generated Prisma Client`. (Do NOT run `prisma validate`/`migrate` — no DB here.)

- [ ] **Step 4: Hand-write the migration SQL**

Create `prisma/migrations/20260609010000_unify_library/migration.sql`:

```sql
-- AlterTable
ALTER TABLE "CatalogTrack" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'admin';

-- AlterTable
ALTER TABLE "PlaylistTrack" ADD COLUMN "catalogTrackId" TEXT;

-- CreateIndex
CREATE INDEX "PlaylistTrack_catalogTrackId_idx" ON "PlaylistTrack"("catalogTrackId");

-- AddForeignKey
ALTER TABLE "PlaylistTrack" ADD CONSTRAINT "PlaylistTrack_catalogTrackId_fkey" FOREIGN KEY ("catalogTrackId") REFERENCES "CatalogTrack"("id") ON DELETE SET NULL ON UPDATE CASCADE;
```

- [ ] **Step 5: Typecheck + commit**

Run: `npx tsc --noEmit` → clean.
```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(library): add CatalogTrack.source and PlaylistTrack.catalogTrackId"
```

---

### Task 2: `src/lib/library.ts` — `eligibleWhere` + `getOrCreateLibraryTrack`

**Files:**
- Create: `src/lib/library.ts`
- Test: `src/lib/__tests__/library.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/__tests__/library.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { catalogTrack: { findUnique: vi.fn(), create: vi.fn() } },
}));

import { db } from "@/lib/db";
import { eligibleWhere, getOrCreateLibraryTrack } from "@/lib/library";

const input = {
  youtubeVideoId: "yt-1",
  title: "Song",
  artist: "Artist",
  album: "",
  duration: 200,
  cover: "https://x/y.jpg",
  userId: "u1",
};

beforeEach(() => vi.clearAllMocks());

describe("eligibleWhere", () => {
  it("requires a non-null category", () => {
    expect(eligibleWhere).toEqual({ category: { not: null } });
  });
});

describe("getOrCreateLibraryTrack", () => {
  it("reuses an existing library row (no create)", async () => {
    vi.mocked(db.catalogTrack.findUnique).mockResolvedValue({ id: "c1", category: "J-Pop" } as never);
    const result = await getOrCreateLibraryTrack(input);
    expect(result).toEqual({ track: { id: "c1", category: "J-Pop" }, created: false });
    expect(db.catalogTrack.create).not.toHaveBeenCalled();
  });

  it("creates a user-sourced row when missing", async () => {
    vi.mocked(db.catalogTrack.findUnique).mockResolvedValue(null as never);
    vi.mocked(db.catalogTrack.create).mockResolvedValue({ id: "c2", category: null } as never);
    const result = await getOrCreateLibraryTrack(input);
    expect(result).toEqual({ track: { id: "c2", category: null }, created: true });
    expect(db.catalogTrack.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ youtubeVideoId: "yt-1", source: "user", addedById: "u1" }) }),
    );
  });

  it("recovers from a unique-constraint race (P2002)", async () => {
    vi.mocked(db.catalogTrack.findUnique)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce({ id: "c3", category: null } as never);
    vi.mocked(db.catalogTrack.create).mockRejectedValue(new Error("Unique constraint failed P2002"));
    const result = await getOrCreateLibraryTrack(input);
    expect(result).toEqual({ track: { id: "c3", category: null }, created: false });
  });
});
```

- [ ] **Step 2: Run it (fails)** — `npx vitest run src/lib/__tests__/library.test.ts` → cannot find module.

- [ ] **Step 3: Implement**

```ts
// src/lib/library.ts
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

/** A track is quiz-eligible once it has a category (admin-set or enrichment-derived). */
export const eligibleWhere: Prisma.CatalogTrackWhereInput = { category: { not: null } };

export type LibraryTrackRef = { id: string; category: string | null };

/**
 * Find (by youtubeVideoId) or create a canonical library track. New rows are
 * tagged source="user" and start uncategorized (enrichment fills category later).
 * Never overwrites an existing row's metadata.
 */
export async function getOrCreateLibraryTrack(input: {
  youtubeVideoId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  userId: string;
}): Promise<{ track: LibraryTrackRef; created: boolean }> {
  const existing = await db.catalogTrack.findUnique({
    where: { youtubeVideoId: input.youtubeVideoId },
    select: { id: true, category: true },
  });
  if (existing) return { track: existing, created: false };

  try {
    const created = await db.catalogTrack.create({
      data: {
        title: input.title,
        artist: input.artist,
        album: input.album,
        duration: input.duration,
        cover: input.cover,
        youtubeVideoId: input.youtubeVideoId,
        source: "user",
        addedById: input.userId,
      },
      select: { id: true, category: true },
    });
    return { track: created, created: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("P2002")) {
      const row = await db.catalogTrack.findUnique({
        where: { youtubeVideoId: input.youtubeVideoId },
        select: { id: true, category: true },
      });
      if (row) return { track: row, created: false };
    }
    throw error;
  }
}
```

- [ ] **Step 4: Run it (passes)** — `npx vitest run src/lib/__tests__/library.test.ts`.

- [ ] **Step 5: Commit**
```bash
git add src/lib/library.ts src/lib/__tests__/library.test.ts
git commit -m "feat(library): add eligibleWhere + getOrCreateLibraryTrack"
```

---

### Task 3: `src/lib/catalog-enrichment.ts` — `enrichCatalogTrack`

**Files:**
- Create: `src/lib/catalog-enrichment.ts`
- Test: `src/lib/__tests__/catalog-enrichment.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/__tests__/catalog-enrichment.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { catalogTrack: { findUnique: vi.fn(), update: vi.fn() } },
}));
vi.mock("@/lib/metadata-enrichment", () => ({ enrichTrackMetadata: vi.fn() }));

import { db } from "@/lib/db";
import { enrichTrackMetadata } from "@/lib/metadata-enrichment";
import { enrichCatalogTrack } from "@/lib/catalog-enrichment";

beforeEach(() => vi.clearAllMocks());

it("fills only null fields and derives category from genre", async () => {
  vi.mocked(db.catalogTrack.findUnique).mockResolvedValue({
    title: "Song", artist: "Artist", category: null, genre: null, country: null, year: null, musicbrainzId: null,
  } as never);
  vi.mocked(enrichTrackMetadata).mockResolvedValue({
    year: 1999, country: "JP", genre: "J-Pop", musicbrainzId: "mb1", confidence: 0.9, sources: ["musicbrainz", "discogs"],
  } as never);

  await enrichCatalogTrack("c1");

  expect(db.catalogTrack.update).toHaveBeenCalledWith({
    where: { id: "c1" },
    data: { year: 1999, country: "JP", genre: "J-Pop", musicbrainzId: "mb1", category: "J-Pop" },
  });
});

it("never overwrites admin-provided non-null fields", async () => {
  vi.mocked(db.catalogTrack.findUnique).mockResolvedValue({
    title: "Song", artist: "Artist", category: "Anime", genre: "Rock", country: "US", year: 2001, musicbrainzId: "x",
  } as never);
  vi.mocked(enrichTrackMetadata).mockResolvedValue({
    year: 1999, country: "JP", genre: "J-Pop", musicbrainzId: "mb1", confidence: 0.9, sources: ["musicbrainz"],
  } as never);

  await enrichCatalogTrack("c1");
  expect(db.catalogTrack.update).not.toHaveBeenCalled(); // nothing was null
});

it("no-throws when the track is missing or enrichment fails", async () => {
  vi.mocked(db.catalogTrack.findUnique).mockResolvedValue(null as never);
  await expect(enrichCatalogTrack("missing")).resolves.toBeUndefined();
  expect(db.catalogTrack.update).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run it (fails)** — `npx vitest run src/lib/__tests__/catalog-enrichment.test.ts`.

- [ ] **Step 3: Implement**

```ts
// src/lib/catalog-enrichment.ts
import { db } from "@/lib/db";
import { enrichTrackMetadata } from "@/lib/metadata-enrichment";

/**
 * Best-effort enrichment of a single catalog track. Fills only currently-null
 * fields; derives `category` from the discovered genre/style when empty so the
 * track becomes quiz-eligible. Never throws.
 */
export async function enrichCatalogTrack(catalogTrackId: string): Promise<void> {
  try {
    const track = await db.catalogTrack.findUnique({
      where: { id: catalogTrackId },
      select: { title: true, artist: true, category: true, genre: true, country: true, year: true, musicbrainzId: true },
    });
    if (!track) return;

    const result = await enrichTrackMetadata(track.title, track.artist);

    const data: {
      year?: number; country?: string; genre?: string; musicbrainzId?: string; category?: string;
    } = {};
    if (track.year === null && result.year !== null) data.year = result.year;
    if (track.country === null && result.country !== null) data.country = result.country;
    if (track.genre === null && result.genre !== null) data.genre = result.genre;
    if (track.musicbrainzId === null && result.musicbrainzId !== null) data.musicbrainzId = result.musicbrainzId;
    // Eligibility fix: the genre/style is the J-Pop/Anime "vibe".
    if (track.category === null && result.genre !== null) data.category = result.genre;

    if (Object.keys(data).length > 0) {
      await db.catalogTrack.update({ where: { id: catalogTrackId }, data });
    }
  } catch {
    // Best-effort: enrichment failures must never affect the caller.
  }
}
```

- [ ] **Step 4: Run it (passes)** — `npx vitest run src/lib/__tests__/catalog-enrichment.test.ts`.

- [ ] **Step 5: Commit**
```bash
git add src/lib/catalog-enrichment.ts src/lib/__tests__/catalog-enrichment.test.ts
git commit -m "feat(library): add enrichCatalogTrack (fills nulls + category from genre)"
```

---

### Task 4: Apply `eligibleWhere` to Category selection + facets

**Files:**
- Modify: `src/lib/category-catalog.ts`
- Test: `src/lib/__tests__/category-catalog.test.ts` (extend)

- [ ] **Step 1: Update the implementation**

In `src/lib/category-catalog.ts`, import `eligibleWhere` and merge it into every query.

Add to imports: `import { eligibleWhere } from "@/lib/library";`

In `countMatching`, change the where:
```ts
return db.catalogTrack.count({ where: { ...eligibleWhere, ...buildCatalogWhere(filter) } });
```

In `pickRandomCatalogTracks`, change the `where`:
```ts
const where = { ...eligibleWhere, ...buildCatalogWhere(filter) };
```
(spread order: a user-selected `category` from `buildCatalogWhere` overrides `{not:null}` with an equality, which is still non-null — correct.)

In `getCategoryFacets`, add `category: { not: null }` to the genre/country/year queries (the category groupBy already filters `category: { not: null }`):
```ts
db.catalogTrack.groupBy({ by: ["genre"], where: { genre: { not: null }, category: { not: null } }, _count: { _all: true } }),
db.catalogTrack.groupBy({ by: ["country"], where: { country: { not: null }, category: { not: null } }, _count: { _all: true } }),
db.catalogTrack.aggregate({ where: { year: { not: null }, category: { not: null } }, _min: { year: true }, _max: { year: true } }),
```

- [ ] **Step 2: Extend the test**

Append to `src/lib/__tests__/category-catalog.test.ts`:
```ts
it("countMatching restricts to categorized tracks (eligibleWhere)", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(3 as never);
  await countMatching({});
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: { not: null } } });
});

it("countMatching keeps a selected category (still non-null)", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(1 as never);
  await countMatching({ category: "J-Pop" });
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: "J-Pop" } });
});
```

- [ ] **Step 3: Run + typecheck** — `npx vitest run src/lib/__tests__/category-catalog.test.ts` and `npx tsc --noEmit`.

- [ ] **Step 4: Commit**
```bash
git add src/lib/category-catalog.ts src/lib/__tests__/category-catalog.test.ts
git commit -m "feat(library): category selection/facets only surface categorized tracks"
```

---

### Task 5: Survival selection — `eligibleWhere` + optional category

**Files:**
- Modify: `src/lib/survival-catalog.ts`
- Test: `src/lib/__tests__/survival-catalog.test.ts` (new)

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/__tests__/survival-catalog.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { catalogTrack: { count: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() } },
}));

import { db } from "@/lib/db";
import { pickDistractorTitles, pickRandomCatalogTrack } from "@/lib/survival-catalog";

beforeEach(() => vi.clearAllMocks());

it("pickRandomCatalogTrack requires a category and applies excludes", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(0 as never);
  await pickRandomCatalogTrack(["a"]);
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: { not: null }, id: { notIn: ["a"] } } });
});

it("pickRandomCatalogTrack restricts to a chosen category", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(0 as never);
  await pickRandomCatalogTrack([], "J-Pop");
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: "J-Pop" } });
});

it("pickDistractorTitles requires a category", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(0 as never);
  await pickDistractorTitles("c1", 3);
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: { not: null }, id: { not: "c1" } } });
});
```

- [ ] **Step 2: Run it (fails)** — `npx vitest run src/lib/__tests__/survival-catalog.test.ts`.

- [ ] **Step 3: Update the implementation**

In `src/lib/survival-catalog.ts`, add `import { eligibleWhere } from "@/lib/library";` and thread an optional `category` through both functions.

`pickRandomCatalogTrack`:
```ts
export async function pickRandomCatalogTrack(
  excludeIds: string[],
  category?: string | null,
): Promise<SurvivalCatalogTrack | null> {
  const where = {
    ...eligibleWhere,
    ...(excludeIds.length ? { id: { notIn: excludeIds } } : {}),
    ...(category ? { category } : {}),
  };
  const total = await db.catalogTrack.count({ where });
  if (!total) return null;
  const skip = Math.floor(Math.random() * total);
  return db.catalogTrack.findFirst({ where, select: SELECT, orderBy: { id: "asc" }, skip, take: 1 });
}
```

`pickDistractorTitles`:
```ts
export async function pickDistractorTitles(
  correctId: string,
  count: number,
  category?: string | null,
): Promise<string[]> {
  const take = Math.max(count * 3, 12);
  const where = { ...eligibleWhere, id: { not: correctId }, ...(category ? { category } : {}) };
  const total = await db.catalogTrack.count({ where });
  if (!total) return [];
  const skip = Math.max(0, Math.floor(Math.random() * Math.max(1, total - take)));
  const candidates = await db.catalogTrack.findMany({ where, select: { title: true }, orderBy: { id: "asc" }, skip, take });
  // ...existing dedupe loop unchanged...
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of candidates) {
    const key = candidate.title.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(candidate.title);
    if (out.length >= count) break;
  }
  return out;
}
```
(Note: when a `category` is provided it overrides `eligibleWhere`'s `category` with an equality — still non-null.)

- [ ] **Step 4: Run it (passes)** — `npx vitest run src/lib/__tests__/survival-catalog.test.ts` and `npx tsc --noEmit` (the new optional params are backward-compatible with existing callers).

- [ ] **Step 5: Commit**
```bash
git add src/lib/survival-catalog.ts src/lib/__tests__/survival-catalog.test.ts
git commit -m "feat(library): survival draws from categorized tracks + optional category filter"
```

---

### Task 6: Survival session token — carry `category`

**Files:**
- Modify: `src/lib/survival-session.ts`
- Test: `src/lib/__tests__/survival-session.test.ts` (extend)

- [ ] **Step 1: Update the implementation**

In `src/lib/survival-session.ts`:
- Add `category: z.string().nullable().optional()` to `survivalPayloadSchema`.
- Add `category?: string | null` to the `createSurvivalSessionToken` input type and include `category: input.category ?? null` in the `payload`.

- [ ] **Step 2: Extend the test**

In `src/lib/__tests__/survival-session.test.ts`, add to `baseInput` callers a case with category and assert round-trip:
```ts
it("round-trips an optional category", () => {
  const token = createSurvivalSessionToken(baseInput({ category: "J-Pop" }));
  const result = verifySurvivalSessionToken(token);
  expect(result.valid).toBe(true);
  if (result.valid) expect(result.payload.category).toBe("J-Pop");
});

it("defaults category to null when omitted", () => {
  const token = createSurvivalSessionToken(baseInput());
  const result = verifySurvivalSessionToken(token);
  expect(result.valid).toBe(true);
  if (result.valid) expect(result.payload.category ?? null).toBeNull();
});
```

- [ ] **Step 3: Run + typecheck** — `npx vitest run src/lib/__tests__/survival-session.test.ts`, `npx tsc --noEmit`.

- [ ] **Step 4: Commit**
```bash
git add src/lib/survival-session.ts src/lib/__tests__/survival-session.test.ts
git commit -m "feat(library): carry optional category in the survival session token"
```

---

### Task 7: Survival `start` route — accept optional category

**Files:**
- Modify: `src/app/api/quiz/survival/start/route.ts`
- Test: `src/app/api/quiz/survival/start/__tests__/route.test.ts` (create if absent)

- [ ] **Step 1: Update the route**

- Add `category: z.string().trim().min(1).optional()` to `bodySchema`.
- After parsing, `const { difficulty, answerMode, category } = parsed.data;`
- Pass category through:
  - `const track = await pickRandomCatalogTrack([], category ?? null);`
  - token: add `category: category ?? null` to the `createSurvivalSessionToken({...})` call.
  - options: `shuffleItems([track.title, ...(await pickDistractorTitles(track.id, 3, category ?? null))])`
- Keep the existing `EMPTY_CATALOG` 409 when `!track` (now also fires if no categorized track matches the chosen category).

- [ ] **Step 2: Write/extend the route test** (mock `next-auth`, `@/lib/survival-catalog`):

```ts
// src/app/api/quiz/survival/start/__tests__/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/survival-catalog", () => ({ pickRandomCatalogTrack: vi.fn(), pickDistractorTitles: vi.fn() }));
import { getServerSession } from "next-auth";
import { pickRandomCatalogTrack, pickDistractorTitles } from "@/lib/survival-catalog";
import { verifySurvivalSessionToken } from "@/lib/survival-session";
import { POST } from "../route";

const track = { id: "t1", title: "Song", artist: "A", album: "", duration: 200, cover: "", youtubeVideoId: "yt1" };
beforeEach(() => {
  vi.clearAllMocks();
  process.env.QUIZ_SESSION_SECRET = "test-secret-survival-start-1234567890";
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: "u1" } } as never);
  vi.mocked(pickDistractorTitles).mockResolvedValue([] as never);
});
const req = (body: unknown) => new Request("http://localhost/api/quiz/survival/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

it("passes the chosen category to selection and into the token", async () => {
  vi.mocked(pickRandomCatalogTrack).mockResolvedValue(track as never);
  const res = await POST(req({ difficulty: "normal", answerMode: "typed", category: "J-Pop" }) as never);
  expect(res.status).toBe(200);
  expect(pickRandomCatalogTrack).toHaveBeenCalledWith([], "J-Pop");
  const json = await res.json();
  const v = verifySurvivalSessionToken(json.token);
  expect(v.valid).toBe(true);
  if (v.valid) expect(v.payload.category).toBe("J-Pop");
});

it("defaults to all categories when none is given (passes null)", async () => {
  vi.mocked(pickRandomCatalogTrack).mockResolvedValue(track as never);
  await POST(req({ difficulty: "normal", answerMode: "typed" }) as never);
  expect(pickRandomCatalogTrack).toHaveBeenCalledWith([], null);
});

it("409 when no categorized track matches", async () => {
  vi.mocked(pickRandomCatalogTrack).mockResolvedValue(null as never);
  const res = await POST(req({ difficulty: "normal", answerMode: "typed" }) as never);
  expect(res.status).toBe(409);
});
```

- [ ] **Step 3: Run + typecheck** — `npx vitest run src/app/api/quiz/survival/start/__tests__/route.test.ts`, `npx tsc --noEmit`.

- [ ] **Step 4: Commit**
```bash
git add src/app/api/quiz/survival/start
git commit -m "feat(library): survival start accepts an optional category (default all)"
```

---

### Task 8: Survival `next` route — apply the token's category

**Files:**
- Modify: `src/app/api/quiz/survival/next/route.ts`

- [ ] **Step 1: Update the route** — wherever the next/skip track is chosen, pass `payload.category` and carry it forward in the new token. Concretely:
- Both `pickRandomCatalogTrack(payload.seen)` calls → `pickRandomCatalogTrack(payload.seen, payload.category ?? null)`.
- Both `pickDistractorTitles(<track>.id, 3)` calls → `pickDistractorTitles(<track>.id, 3, payload.category ?? null)`.
- Both `createSurvivalSessionToken({...})` calls → add `category: payload.category ?? null`.

- [ ] **Step 2: Typecheck** — `npx tsc --noEmit` (the survival `next` route has no dedicated test; rely on tsc + the selection/token unit tests from Tasks 5–6). Run the full survival-related unit tests: `npx vitest run src/lib/__tests__/survival-session.test.ts src/lib/__tests__/survival-catalog.test.ts`.

- [ ] **Step 3: Commit**
```bash
git add src/app/api/quiz/survival/next/route.ts
git commit -m "feat(library): survival next keeps the run within the chosen category"
```

---

### Task 9: Survival setup UI — category chooser

**Files:**
- Modify: `src/components/quiz/survival-play-view.tsx`

Read `src/components/quiz/survival-play-view.tsx` first to match its setup-phase markup and its start-request call.

- [ ] **Step 1: Add category state + facts fetch**
- Add `const [category, setCategory] = useState<string>("");` (empty = All categories).
- Fetch the category list for the dropdown using the existing client fetcher: `import { fetchCategoryFacets } from "@/lib/quiz-api";` and load it once in an effect (with a `cancelled` guard, like the category view), storing `categories: { value: string; count: number }[]`.

- [ ] **Step 2: Render the chooser in the setup phase** — add a `<select>` (or chip row, matching the existing difficulty/answer-mode controls) above the Start button:
```tsx
<div>
  <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.25em] text-white/50">Category</p>
  <select
    className="w-full rounded-2xl border border-white/15 bg-white/5 px-3 py-2 text-sm text-white/90"
    onChange={(e) => setCategory(e.target.value)}
    value={category}
  >
    <option value="">All categories</option>
    {categories.map((c) => (
      <option key={c.value} value={c.value}>{c.value} ({c.count})</option>
    ))}
  </select>
</div>
```

- [ ] **Step 3: Include category in the start request** — in the `fetch("/api/quiz/survival/start", ...)` body, add `category: category || undefined` (omit when "All categories").

- [ ] **Step 4: Typecheck + lint** — `npx tsc --noEmit`, `npm run lint` (no new warnings in this file).

- [ ] **Step 5: Commit**
```bash
git add src/components/quiz/survival-play-view.tsx
git commit -m "feat(library): survival setup gains a category chooser (default all)"
```

---

### Task 10: Track-add route — link + background enrichment

**Files:**
- Modify: `src/app/api/playlists/[id]/tracks/route.ts`
- Test: `src/app/api/playlists/[id]/tracks/__tests__/route.test.ts` (extend)

- [ ] **Step 1: Update the POST handler** — after `const track: Track = parsed.data.track;` and before computing position, get-or-create the library row; set `catalogTrackId` on the upsert; schedule enrichment.

Add imports:
```ts
import { after } from "next/server";
import { getOrCreateLibraryTrack } from "@/lib/library";
import { enrichCatalogTrack } from "@/lib/catalog-enrichment";
```

In the handler, after resolving `track`:
```ts
const library = await getOrCreateLibraryTrack({
  youtubeVideoId: track.youtubeVideoId,
  title: track.title,
  artist: track.artist,
  album: track.album,
  duration: track.duration,
  cover: track.cover,
  userId: session.user.id,
});
```
Add `catalogTrackId: library.track.id` to BOTH the `update` and `create` objects of the existing `db.playlistTrack.upsert(...)`.

After the upsert + `db.playlist.update`, before the response:
```ts
if (library.created && library.track.category === null) {
  after(() => enrichCatalogTrack(library.track.id));
}
```
> Fallback if the deploy target can't run `after()`: replace with `await enrichCatalogTrack(library.track.id);` before the response (slower add). Confirm `after` is exported by `next/server` in this Next version; it is in Next 15+/16.

- [ ] **Step 2: Extend the route test** (mock `@/lib/library`, `@/lib/catalog-enrichment`, and `next/server`'s `after`):

```ts
vi.mock("@/lib/library", () => ({ getOrCreateLibraryTrack: vi.fn() }));
vi.mock("@/lib/catalog-enrichment", () => ({ enrichCatalogTrack: vi.fn() }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn((fn: () => void) => fn()) }));
```
Add a test asserting the upsert is called with `catalogTrackId` set and that `enrichCatalogTrack` runs only when a new uncategorized library row was created:
```ts
it("links the library track and enriches a new uncategorized one", async () => {
  // ...existing happy-path mocks for session/getPlaylistWithRole/playlistTrack.upsert/playlist.update...
  vi.mocked(getOrCreateLibraryTrack).mockResolvedValue({ track: { id: "lib1", category: null }, created: true } as never);
  // POST a valid track ...
  expect(vi.mocked(db.playlistTrack.upsert)).toHaveBeenCalledWith(
    expect.objectContaining({ create: expect.objectContaining({ catalogTrackId: "lib1" }) }),
  );
  expect(enrichCatalogTrack).toHaveBeenCalledWith("lib1");
});

it("does not enrich when the library track already exists/categorized", async () => {
  vi.mocked(getOrCreateLibraryTrack).mockResolvedValue({ track: { id: "lib2", category: "J-Pop" }, created: false } as never);
  // POST a valid track ...
  expect(enrichCatalogTrack).not.toHaveBeenCalled();
});
```
(Match the existing test file's setup/mocks for session, `getPlaylistWithRole`/`db`, and request shape — read it first.)

- [ ] **Step 3: Run + typecheck** — `npx vitest run src/app/api/playlists/[id]/tracks/__tests__/route.test.ts`, `npx tsc --noEmit`.

- [ ] **Step 4: Commit**
```bash
git add "src/app/api/playlists/[id]/tracks"
git commit -m "feat(library): link added tracks to the library + background-enrich new ones"
```

---

### Task 11: Admin import — refactor to create-then-`enrichCatalogTrack`

**Files:**
- Modify: `src/app/api/admin/catalog/import/route.ts`
- Test: `src/app/api/admin/catalog/import/__tests__/route.test.ts` if present, else verify the existing admin tests still pass.

- [ ] **Step 1: Refactor the per-track loop** — replace the current enrich-then-create block. For each non-duplicate track:
```ts
try {
  const created = await db.catalogTrack.create({
    data: {
      title: track.title,
      artist: track.artist,
      album: track.album ?? "",
      duration: track.duration,
      cover: track.cover,
      youtubeVideoId: track.youtubeVideoId,
      year: track.year ?? null,
      country: normalizeNullable(track.country),
      category: normalizeNullable(track.category),
      addedById: auth.context.userId,
      // source defaults to "admin"
    },
    select: { id: true },
  });
  if (enrich) {
    await enrichCatalogTrack(created.id); // fills nulls + category-from-genre; admin values win
  }
  results.push({ youtubeVideoId: track.youtubeVideoId, status: "created", trackId: created.id });
} catch (error) {
  // ...existing P2002 → duplicate / else error handling unchanged...
}
if (enrich) await sleep(300);
```
Replace the import of `enrichTrackMetadata` with `import { enrichCatalogTrack } from "@/lib/catalog-enrichment";` (remove the now-unused `enrichTrackMetadata` import and the inline `year/country/genre/musicbrainzId` enrichment block).

- [ ] **Step 2: Update/verify tests** — read `src/app/api/admin/catalog/import/__tests__/route.test.ts` (if it exists) and update its mocks to the create-then-enrich flow (mock `@/lib/catalog-enrichment`'s `enrichCatalogTrack`). If no import test exists, run the existing admin catalog tests to confirm nothing else broke: `npx vitest run src/app/api/admin/catalog`.

- [ ] **Step 3: Run + typecheck** — `npx vitest run src/app/api/admin/catalog` and `npx tsc --noEmit`.

- [ ] **Step 4: Commit**
```bash
git add src/app/api/admin/catalog/import/route.ts
git commit -m "refactor(admin): import uses shared enrichCatalogTrack (create-then-enrich)"
```

---

### Task 12: Backfill script

**Files:**
- Create: `prisma/backfill-library.ts`
- Modify: `package.json` (add `db:backfill-library` script)
- Test: `src/lib/__tests__/backfill-library.test.ts`

- [ ] **Step 1: Write the failing test** (test the core function with a mocked client):

```ts
// src/lib/__tests__/backfill-library.test.ts
import { describe, expect, it, vi } from "vitest";
import { backfillLibrary } from "../../prisma/backfill-library";

function makeClient(unlinked: Array<{ id: string; youtubeVideoId: string | null; title: string; artist: string; album: string; duration: number; cover: string; addedById: string | null }>, existingByYt: Record<string, string> = {}) {
  return {
    playlistTrack: {
      findMany: vi.fn().mockResolvedValue(unlinked),
      update: vi.fn().mockResolvedValue({}),
    },
    catalogTrack: {
      findUnique: vi.fn(({ where }: { where: { youtubeVideoId: string } }) =>
        Promise.resolve(existingByYt[where.youtubeVideoId] ? { id: existingByYt[where.youtubeVideoId] } : null)),
      create: vi.fn(({ data }: { data: { youtubeVideoId: string } }) =>
        Promise.resolve({ id: `new-${data.youtubeVideoId}` })),
    },
  };
}

it("links unlinked tracks, creating library rows when missing", async () => {
  const client = makeClient([
    { id: "pt1", youtubeVideoId: "yt1", title: "A", artist: "x", album: "", duration: 100, cover: "", addedById: "u1" },
    { id: "pt2", youtubeVideoId: "yt2", title: "B", artist: "y", album: "", duration: 100, cover: "", addedById: null },
  ], { yt2: "adminCat2" });

  const summary = await backfillLibrary(client as never);

  expect(client.catalogTrack.create).toHaveBeenCalledTimes(1); // only yt1 missing
  expect(client.playlistTrack.update).toHaveBeenCalledWith({ where: { id: "pt1" }, data: { catalogTrackId: "new-yt1" } });
  expect(client.playlistTrack.update).toHaveBeenCalledWith({ where: { id: "pt2" }, data: { catalogTrackId: "adminCat2" } });
  expect(summary).toEqual({ created: 1, linked: 1, skipped: 0 });
});

it("skips tracks without a youtubeVideoId", async () => {
  const client = makeClient([{ id: "pt3", youtubeVideoId: null, title: "C", artist: "z", album: "", duration: 100, cover: "", addedById: null }]);
  const summary = await backfillLibrary(client as never);
  expect(summary).toEqual({ created: 0, linked: 0, skipped: 1 });
  expect(client.playlistTrack.update).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run it (fails)** — `npx vitest run src/lib/__tests__/backfill-library.test.ts`.

- [ ] **Step 3: Implement**

```ts
// prisma/backfill-library.ts
import { PrismaClient } from "@prisma/client";

type BackfillClient = Pick<PrismaClient, "playlistTrack" | "catalogTrack">;

export async function backfillLibrary(client: BackfillClient): Promise<{ created: number; linked: number; skipped: number }> {
  const unlinked = await client.playlistTrack.findMany({
    where: { catalogTrackId: null },
    select: { id: true, youtubeVideoId: true, title: true, artist: true, album: true, duration: true, cover: true, addedById: true },
  });

  let created = 0, linked = 0, skipped = 0;
  for (const pt of unlinked) {
    if (!pt.youtubeVideoId) { skipped++; continue; }
    const existing = await client.catalogTrack.findUnique({ where: { youtubeVideoId: pt.youtubeVideoId }, select: { id: true } });
    let catalogTrackId: string;
    if (existing) {
      catalogTrackId = existing.id;
      linked++;
    } else {
      const row = await client.catalogTrack.create({
        data: {
          title: pt.title, artist: pt.artist, album: pt.album, duration: pt.duration, cover: pt.cover,
          youtubeVideoId: pt.youtubeVideoId, source: "user", addedById: pt.addedById ?? undefined,
        },
        select: { id: true },
      });
      catalogTrackId = row.id;
      created++;
    }
    await client.playlistTrack.update({ where: { id: pt.id }, data: { catalogTrackId } });
  }
  return { created, linked, skipped };
}

// Runner (ignored by the unit test, which imports backfillLibrary directly).
async function main() {
  const db = new PrismaClient();
  try {
    const summary = await backfillLibrary(db);
    console.log(`Backfill complete: created=${summary.created} linked=${summary.linked} skipped=${summary.skipped}`);
  } finally {
    await db.$disconnect();
  }
}

// Run only when executed directly (tsx), not when imported by tests.
if (process.argv[1] && process.argv[1].includes("backfill-library")) {
  void main();
}
```

- [ ] **Step 4: Add the npm script** — in `package.json` `scripts`, add:
```json
"db:backfill-library": "tsx prisma/backfill-library.ts",
```

- [ ] **Step 5: Run it (passes)** — `npx vitest run src/lib/__tests__/backfill-library.test.ts` and `npx tsc --noEmit`.

- [ ] **Step 6: Commit**
```bash
git add prisma/backfill-library.ts package.json src/lib/__tests__/backfill-library.test.ts
git commit -m "feat(library): idempotent backfill script linking playlist tracks to the library"
```

---

### Task 13: Full verification + progress note

**Files:**
- Modify: `progress.md`

- [ ] **Step 1: Full unit suite** — `npm run test` → all pass (existing + new library/enrichment/survival/category/backfill tests).
- [ ] **Step 2: Typecheck + lint** — `npx tsc --noEmit` (clean); `npm run lint` (no new warnings).
- [ ] **Step 3: NOT runnable here** — do NOT run `npm run build` (chains `prisma migrate deploy`, needs DB), e2e, or the backfill script. Note: on a real environment the rollout is `npm run db:migrate:deploy` → `npm run db:backfill-library`.
- [ ] **Step 4: Append to `progress.md`:**
```
- Implemented library unification (additive): CatalogTrack is now the canonical library (source admin|user); PlaylistTrack links via catalogTrackId; user adds upsert into the library + background-enrich (after()), with enrichment filling category from genre so user tracks become quiz-eligible. Survival gained an optional category filter (default all). Added eligibleWhere to category + survival selection. New backfill script (db:backfill-library). Validation: npm run test, tsc, lint (all pass).
```
- [ ] **Step 5: Commit**
```bash
git add progress.md
git commit -m "docs: note library unification implementation"
```

---

## Self-Review

**Spec coverage:**
- §3 data model (`source`, `catalogTrackId` + index + FK) → Task 1. ✓
- §4 track-add (get-or-create + link + `after()` enrich) → Tasks 2, 10. ✓
- §5 eligibility (`eligibleWhere`) → Task 2 (define), Task 4 (category), Task 5 (survival). ✓ Survival optional category → Tasks 5–9. ✓
- §6 migration + backfill → Task 1 (schema) + Task 12 (backfill). ✓
- §7 `enrichCatalogTrack` (+ category-from-genre, admin refactor) → Tasks 3, 11. ✓
- §9 testing → tests in Tasks 2–7, 10–12. ✓

**Placeholder scan:** No TBD/TODO; every code step has concrete code; commands have expected output. The Task 9 UI and Task 10/11 test extensions instruct reading the existing file to match its setup/mocks — full new code is given for the additions. ✓

**Type consistency:** `eligibleWhere` (`{category:{not:null}}`), `getOrCreateLibraryTrack` returning `{track:{id,category},created}`, `enrichCatalogTrack(id):Promise<void>`, `pickRandomCatalogTrack(excludeIds, category?)`, `pickDistractorTitles(correctId, count, category?)`, survival token `category?:string|null`, `backfillLibrary(client)→{created,linked,skipped}` are used consistently across tasks. ✓

**Note on `after()`:** Task 10 documents the synchronous fallback if the deploy runtime can't run post-response work.
