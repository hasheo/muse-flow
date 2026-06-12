# Catalog Search & Import Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A two-command CLI — `catalog:search <country> <from>-<to> [genre]` discovers tracks via YouTube Music, enriches/tags them, and writes a reviewable preview file; `catalog:import <file>` inserts the approved rows into the catalog.

**Architecture:** Extract the existing `ytmusic-api` song search into a reusable lib. Pure helpers (query building, year-range parse, candidate classification, dedupe) live in `src/lib/catalog-search.ts` and are unit-tested; the `prisma/` runners orchestrate I/O (search + enrich + DB + file). Tags come from the existing MusicBrainz/Discogs enrichment; inserts are `CatalogTrack` rows with `source="admin"`, deduped by `youtubeVideoId`.

**Tech Stack:** TypeScript, `ytmusic-api`, Prisma 6, zod, tsx, dotenv, vitest.

**Spec:** `docs/superpowers/specs/2026-06-10-catalog-search-import-design.md`

**Conventions / environment (this repo & sandbox):**
- Branch `feat/category-quiz-mode` (one branch per owner). NO build/e2e needed. DB **is** reachable via `.env` (Neon) for live runs, but unit tests mock the DB. Verify with `npx vitest run`, `npx tsc --noEmit`, `npm run lint`.
- `prisma/` scripts self-load `.env` with `import { config as loadEnv } from "dotenv"` called inside `main()` (matches `backfill-library.ts` / `enrich-uncategorized.ts`).
- `tsx` does not resolve the `@/` path alias at runtime → `prisma/` scripts import app code via **relative** paths (`../src/lib/...`). Type-only `@/` imports are fine anywhere (erased by esbuild).

---

### Task 1: Extract `searchYouTubeMusic` into a reusable lib

**Files:**
- Create: `src/lib/youtube-music-search.ts`
- Modify: `src/app/api/youtube/search/route.ts`

- [ ] **Step 1: Create the lib** (lift the singleton + song search verbatim from the route)

```ts
// src/lib/youtube-music-search.ts
import YTMusic from "ytmusic-api";

import type { Track } from "@/lib/catalog";

let ytmusicInstance: YTMusic | null = null;

async function getYTMusic(): Promise<YTMusic> {
  if (!ytmusicInstance) {
    ytmusicInstance = new YTMusic();
    await ytmusicInstance.initialize();
  }
  return ytmusicInstance;
}

/** Search YouTube Music (unofficial) for songs, mapped to the app's Track shape. */
export async function searchYouTubeMusic(query: string, limit = 20): Promise<Track[]> {
  const ytmusic = await getYTMusic();
  const songs = await ytmusic.searchSongs(query);

  return songs.slice(0, limit).flatMap((song) => {
    if (!song.videoId) return [];
    const thumbnail =
      song.thumbnails.find((t) => t.width >= 300) ?? song.thumbnails[song.thumbnails.length - 1];
    return [
      {
        id: `yt-${song.videoId}`,
        sourceType: "youtube" as const,
        youtubeVideoId: song.videoId,
        title: song.name,
        artist: song.artist.name,
        album: song.album?.name ?? "",
        cover: thumbnail?.url ?? "",
        duration: song.duration ?? 0,
      },
    ];
  });
}
```

- [ ] **Step 2: Refactor the route to use it**

In `src/app/api/youtube/search/route.ts`:
- Remove the `import YTMusic from "ytmusic-api";` line, the `let ytmusicInstance`, `getYTMusic`, and `searchWithYTMusic` definitions (lines ~3, ~87–123).
- Add `import { searchYouTubeMusic } from "@/lib/youtube-music-search";`.
- Replace the call `const tracks = await searchWithYTMusic(query);` with `const tracks = await searchYouTubeMusic(query);`.
- Leave everything else (YouTube Data API fallback, rate limit, handler) unchanged.

- [ ] **Step 3: Verify the route test still passes**

Run: `npx vitest run src/app/api/youtube/search/__tests__/route.test.ts`
Expected: PASS. (The test mocks the `ytmusic-api` package, which the new lib still uses, so the mock continues to apply. If it referenced the route's internal function name, update it to mock `@/lib/youtube-music-search`'s `searchYouTubeMusic` instead.)

- [ ] **Step 4: Typecheck + commit**

Run: `npx tsc --noEmit` → clean.
```bash
git add src/lib/youtube-music-search.ts "src/app/api/youtube/search/route.ts"
git commit -m "refactor(youtube): extract searchYouTubeMusic into a reusable lib"
```

---

### Task 2: Pure helpers — `src/lib/catalog-search.ts`

**Files:**
- Create: `src/lib/catalog-search.ts`
- Test: `src/lib/__tests__/catalog-search.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/__tests__/catalog-search.test.ts
import { describe, expect, it } from "vitest";

import {
  buildSearchQueries,
  classifyCandidate,
  dedupeByVideoId,
  parseYearRange,
} from "@/lib/catalog-search";

describe("parseYearRange", () => {
  it("parses a valid range", () => {
    expect(parseYearRange("2000-2010")).toEqual({ from: 2000, to: 2010 });
  });
  it("rejects malformed input", () => {
    expect(() => parseYearRange("2000")).toThrow();
    expect(() => parseYearRange("abcd-2010")).toThrow();
  });
  it("rejects from > to", () => {
    expect(() => parseYearRange("2010-2000")).toThrow();
  });
});

describe("buildSearchQueries", () => {
  it("builds country/range queries and dedupes", () => {
    const q = buildSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2010 } });
    expect(q).toContain("Indonesia songs 2000-2010");
    expect(new Set(q).size).toBe(q.length);
  });
  it("adds a genre query and extra phrases", () => {
    const q = buildSearchQueries({ country: "Japan", range: { from: 2010, to: 2019 }, genre: "anime", extraQueries: ["best anime openings"] });
    expect(q).toContain("Japan anime hits");
    expect(q).toContain("best anime openings");
  });
});

describe("classifyCandidate", () => {
  const range = { from: 2000, to: 2010 };
  it("ok when year is in range and a category was derived", () => {
    expect(classifyCandidate({ year: 2005, country: "ID", genre: "Pop", category: "Pop" }, range)).toBe("ok");
  });
  it("low-confidence when year is out of range", () => {
    expect(classifyCandidate({ year: 2018, country: "ID", genre: "Pop", category: "Pop" }, range)).toBe("low-confidence");
  });
  it("low-confidence when year is unknown", () => {
    expect(classifyCandidate({ year: null, country: "ID", genre: "Pop", category: "Pop" }, range)).toBe("low-confidence");
  });
  it("low-confidence when no category was derived", () => {
    expect(classifyCandidate({ year: 2005, country: "ID", genre: null, category: null }, range)).toBe("low-confidence");
  });
});

describe("dedupeByVideoId", () => {
  it("keeps first occurrence of each videoId", () => {
    const out = dedupeByVideoId([
      { youtubeVideoId: "a", n: 1 },
      { youtubeVideoId: "b", n: 2 },
      { youtubeVideoId: "a", n: 3 },
    ]);
    expect(out.map((x) => x.n)).toEqual([1, 2]);
  });
});
```

- [ ] **Step 2: Run it (fails)** — `npx vitest run src/lib/__tests__/catalog-search.test.ts` → module not found.

- [ ] **Step 3: Implement**

```ts
// src/lib/catalog-search.ts
export type YearRange = { from: number; to: number };

export type SearchInput = {
  country: string;
  range: YearRange;
  genre?: string;
  extraQueries?: string[];
};

export type EnrichedInfo = {
  year: number | null;
  country: string | null;
  genre: string | null;
  category: string | null;
};

export type CandidateStatus = "ok" | "low-confidence";

/** Candidate written to the preview file (duplicates are excluded before this). */
export type Candidate = {
  youtubeVideoId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  year: number | null;
  country: string | null;
  genre: string | null;
  category: string | null;
  status: CandidateStatus;
  enrichedCountry: string | null;
  enrichedYear: number | null;
};

export function parseYearRange(value: string): YearRange {
  const match = value.match(/^(\d{4})-(\d{4})$/);
  if (!match) {
    throw new Error(`Invalid year range "${value}" (expected e.g. 2000-2010)`);
  }
  const from = Number(match[1]);
  const to = Number(match[2]);
  if (from > to) {
    throw new Error(`Invalid year range: from (${from}) is after to (${to})`);
  }
  return { from, to };
}

export function buildSearchQueries(input: SearchInput): string[] {
  const { country, range, genre, extraQueries = [] } = input;
  const queries = [
    `${country} songs ${range.from}-${range.to}`,
    `best ${country} songs ${range.from}s`,
  ];
  if (genre) queries.push(`${country} ${genre} hits`);
  queries.push(...extraQueries);
  return [...new Set(queries.map((q) => q.trim()).filter(Boolean))];
}

export function classifyCandidate(enriched: EnrichedInfo, range: YearRange): CandidateStatus {
  if (enriched.year === null) return "low-confidence";
  if (enriched.year < range.from || enriched.year > range.to) return "low-confidence";
  if (!enriched.category) return "low-confidence";
  return "ok";
}

export function dedupeByVideoId<T extends { youtubeVideoId: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.youtubeVideoId)) continue;
    seen.add(item.youtubeVideoId);
    out.push(item);
  }
  return out;
}
```

- [ ] **Step 4: Run it (passes)** — `npx vitest run src/lib/__tests__/catalog-search.test.ts`.

- [ ] **Step 5: Commit**
```bash
git add src/lib/catalog-search.ts src/lib/__tests__/catalog-search.test.ts
git commit -m "feat(catalog): add pure helpers for catalog search (queries/classify/dedupe)"
```

---

### Task 3: Discovery runner — `prisma/catalog-search.ts`

**Files:**
- Create: `prisma/catalog-search.ts`

- [ ] **Step 1: Implement the runner** (orchestration over the Task 1/2 helpers; no unit test — logic is in the tested helpers)

```ts
// prisma/catalog-search.ts
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";

import {
  buildSearchQueries,
  classifyCandidate,
  dedupeByVideoId,
  parseYearRange,
  type Candidate,
  type SearchInput,
} from "../src/lib/catalog-search";
import { enrichTrackMetadata } from "../src/lib/metadata-enrichment";
import { searchYouTubeMusic } from "../src/lib/youtube-music-search";

type Args = SearchInput & { limit: number; out: string };

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const extraQueries: string[] = [];
  let limit = 60;
  let out = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--limit") limit = Number(argv[++i]);
    else if (a === "--query") extraQueries.push(argv[++i]);
    else if (a === "--out") out = argv[++i];
    else positional.push(a);
  }
  const [country, rangeStr, genre] = positional;
  if (!country || !rangeStr) {
    throw new Error('Usage: catalog:search -- <country> <from>-<to> [genre] [--limit N] [--query "..."]');
  }
  const range = parseYearRange(rangeStr);
  if (!Number.isFinite(limit) || limit <= 0) limit = 60;
  if (!out) out = path.join("tmp", `catalog-candidates-${country}-${range.from}-${range.to}.json`);
  return { country, range, genre, extraQueries, limit, out };
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const db = new PrismaClient();
  try {
    // 1. Search
    const queries = buildSearchQueries(args);
    console.log(`Searching YouTube Music with ${queries.length} queries...`);
    const found: Awaited<ReturnType<typeof searchYouTubeMusic>> = [];
    for (const q of queries) {
      try {
        found.push(...(await searchYouTubeMusic(q)));
      } catch (error) {
        console.warn(`  query failed: "${q}" (${error instanceof Error ? error.message : error})`);
      }
    }
    let unique = dedupeByVideoId(found);

    // 2. Drop ones already in the catalog
    const existing = await db.catalogTrack.findMany({
      where: { youtubeVideoId: { in: unique.map((t) => t.youtubeVideoId) } },
      select: { youtubeVideoId: true },
    });
    const existingIds = new Set(existing.map((e) => e.youtubeVideoId));
    const beforeDupes = unique.length;
    unique = unique.filter((t) => !existingIds.has(t.youtubeVideoId)).slice(0, args.limit);
    console.log(`Found ${beforeDupes} unique tracks; ${beforeDupes - unique.length} already in catalog or over --limit. Enriching ${unique.length}...`);

    // 3. Enrich + classify
    const candidates: Candidate[] = [];
    for (let i = 0; i < unique.length; i++) {
      const t = unique[i];
      let enriched = { year: null as number | null, country: null as string | null, genre: null as string | null };
      try {
        const result = await enrichTrackMetadata(t.title, t.artist);
        enriched = { year: result.year, country: result.country, genre: result.genre };
      } catch {
        // best-effort
      }
      const genre = enriched.genre ?? args.genre ?? null;
      const category = enriched.genre ?? args.genre ?? null; // category = genre/style
      const country = enriched.country ?? args.country;
      const info = { year: enriched.year, country, genre, category };
      candidates.push({
        youtubeVideoId: t.youtubeVideoId,
        title: t.title,
        artist: t.artist,
        album: t.album,
        duration: t.duration,
        cover: t.cover,
        year: enriched.year,
        country,
        genre,
        category,
        status: classifyCandidate(info, args.range),
        enrichedCountry: enriched.country,
        enrichedYear: enriched.year,
      });
      if ((i + 1) % 10 === 0) console.log(`  enriched ${i + 1}/${unique.length}`);
      if (i < unique.length - 1) await sleep(1100); // MusicBrainz politeness
    }

    // 4. Preview: write file + print table
    mkdirSync(path.dirname(args.out), { recursive: true });
    writeFileSync(args.out, JSON.stringify(candidates, null, 2), "utf8");
    console.log(`\n  #  status          year  country     category        title — artist`);
    candidates.forEach((c, i) => {
      const idx = String(i + 1).padStart(3);
      const status = c.status.padEnd(15);
      const year = String(c.year ?? "?").padStart(4);
      const country = String(c.country ?? "?").padEnd(11);
      const category = String(c.category ?? "?").padEnd(15);
      console.log(`${idx}  ${status} ${year}  ${country} ${category} ${c.title} — ${c.artist}`);
    });
    const okCount = candidates.filter((c) => c.status === "ok").length;
    console.log(`\nPreview written to ${args.out} (${candidates.length} candidates, ${okCount} marked "ok").`);
    console.log(`Review/prune the file, then: npm run catalog:import -- ${args.out}`);
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && process.argv[1].includes("catalog-search")) {
  void main();
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean. (If the `ytmusic-api` song fields differ from `searchYouTubeMusic`'s mapping, that's already resolved in Task 1; this file only consumes `Track`.)

- [ ] **Step 3: Commit**
```bash
git add prisma/catalog-search.ts
git commit -m "feat(catalog): add catalog:search discovery + preview runner"
```

---

### Task 4: Import core + runner — `prisma/catalog-import.ts`

**Files:**
- Create: `prisma/catalog-import.ts`
- Test: `src/lib/__tests__/catalog-import.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/__tests__/catalog-import.test.ts
import { expect, it, vi } from "vitest";

import { importCandidates } from "../../../prisma/catalog-import";

function makeClient(existingIds: string[] = []) {
  return {
    catalogTrack: {
      findUnique: vi.fn(({ where }: { where: { youtubeVideoId: string } }) =>
        Promise.resolve(existingIds.includes(where.youtubeVideoId) ? { id: "x" } : null),
      ),
      create: vi.fn(({ data }: { data: { youtubeVideoId: string } }) => Promise.resolve({ id: `new-${data.youtubeVideoId}` })),
    },
  };
}

const valid = {
  youtubeVideoId: "v1",
  title: "Song",
  artist: "Artist",
  album: "",
  duration: 200,
  cover: "https://x/y.jpg",
  year: 2005,
  country: "ID",
  genre: "Pop",
  category: "Pop",
};

it("inserts valid new entries with source=admin", async () => {
  const client = makeClient();
  const summary = await importCandidates(client as never, [valid]);
  expect(summary).toEqual({ created: 1, skipped: 0, invalid: 0 });
  expect(client.catalogTrack.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ youtubeVideoId: "v1", source: "admin", category: "Pop" }) }),
  );
});

it("skips entries already in the catalog", async () => {
  const client = makeClient(["v1"]);
  const summary = await importCandidates(client as never, [valid]);
  expect(summary).toEqual({ created: 0, skipped: 1, invalid: 0 });
  expect(client.catalogTrack.create).not.toHaveBeenCalled();
});

it("counts invalid entries and inserts the rest", async () => {
  const client = makeClient();
  const summary = await importCandidates(client as never, [valid, { title: "missing fields" }]);
  expect(summary).toEqual({ created: 1, skipped: 0, invalid: 1 });
});
```

- [ ] **Step 2: Run it (fails)** — `npx vitest run src/lib/__tests__/catalog-import.test.ts`.

- [ ] **Step 3: Implement**

```ts
// prisma/catalog-import.ts
import { readFileSync } from "node:fs";

import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";
import { z } from "zod";

type ImportClient = Pick<PrismaClient, "catalogTrack">;

export type ImportSummary = { created: number; skipped: number; invalid: number };

const entrySchema = z
  .object({
    youtubeVideoId: z.string().min(1),
    title: z.string().min(1),
    artist: z.string().min(1),
    album: z.string().optional().default(""),
    duration: z.number().int().nonnegative(),
    cover: z.string(),
    year: z.number().int().nullable().optional(),
    country: z.string().nullable().optional(),
    genre: z.string().nullable().optional(),
    category: z.string().nullable().optional(),
  })
  .passthrough(); // ignore extra preview-only fields (status, enriched*)

export async function importCandidates(client: ImportClient, entries: unknown[]): Promise<ImportSummary> {
  let created = 0;
  let skipped = 0;
  let invalid = 0;

  for (const raw of entries) {
    const parsed = entrySchema.safeParse(raw);
    if (!parsed.success) {
      invalid++;
      continue;
    }
    const e = parsed.data;

    const existing = await client.catalogTrack.findUnique({
      where: { youtubeVideoId: e.youtubeVideoId },
      select: { id: true },
    });
    if (existing) {
      skipped++;
      continue;
    }

    try {
      await client.catalogTrack.create({
        data: {
          title: e.title,
          artist: e.artist,
          album: e.album ?? "",
          duration: e.duration,
          cover: e.cover,
          youtubeVideoId: e.youtubeVideoId,
          year: e.year ?? null,
          country: e.country ?? null,
          genre: e.genre ?? null,
          category: e.category ?? null,
          source: "admin",
        },
      });
      created++;
    } catch (error) {
      // Unique race → treat as skipped; anything else → invalid.
      if (error instanceof Error && error.message.includes("P2002")) skipped++;
      else invalid++;
    }
  }

  return { created, skipped, invalid };
}

async function main() {
  loadEnv();
  const file = process.argv[2];
  if (!file) {
    throw new Error("Usage: catalog:import -- <path-to-candidates.json>");
  }
  const entries = JSON.parse(readFileSync(file, "utf8")) as unknown[];
  if (!Array.isArray(entries)) {
    throw new Error("Candidates file must contain a JSON array.");
  }
  const db = new PrismaClient();
  try {
    const summary = await importCandidates(db, entries);
    console.log(`Import complete: created=${summary.created} skipped=${summary.skipped} invalid=${summary.invalid}`);
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && process.argv[1].includes("catalog-import")) {
  void main();
}
```

- [ ] **Step 4: Run it (passes)** — `npx vitest run src/lib/__tests__/catalog-import.test.ts`.

- [ ] **Step 5: Commit**
```bash
git add prisma/catalog-import.ts src/lib/__tests__/catalog-import.test.ts
git commit -m "feat(catalog): add catalog:import (validate + dedupe + insert)"
```

---

### Task 5: npm scripts + gitignore

**Files:**
- Modify: `package.json`
- Modify: `.gitignore`

- [ ] **Step 1: Add npm scripts** — in `package.json` `scripts`, after `db:enrich-uncategorized`:
```json
"catalog:search": "tsx prisma/catalog-search.ts",
"catalog:import": "tsx prisma/catalog-import.ts"
```

- [ ] **Step 2: Ignore the preview output dir** — ensure `.gitignore` contains a `tmp/` line (add it if missing):
```
tmp/
```

- [ ] **Step 3: Typecheck + commit**

Run: `npx tsc --noEmit` → clean.
```bash
git add package.json .gitignore
git commit -m "chore(catalog): add catalog:search/import scripts; ignore tmp/"
```

---

### Task 6: Full verification + progress note

**Files:**
- Modify: `progress.md`

- [ ] **Step 1: Full unit suite** — `npm run test` → all pass (incl. catalog-search + catalog-import tests).
- [ ] **Step 2: Typecheck + lint** — `npx tsc --noEmit` clean; `npm run lint` (no NEW warnings; the 2 pre-existing `track-list.tsx` warnings are unrelated).
- [ ] **Step 3: NOT runnable as a unit gate** — the live `catalog:search` run (hits YouTube Music + MusicBrainz + Neon) is a manual/operational step, not part of CI. Document the usage:
  ```
  npm run catalog:search -- Indonesia 2000-2010      # writes tmp/catalog-candidates-*.json
  # review/prune the file, then:
  npm run catalog:import -- tmp/catalog-candidates-Indonesia-2000-2010.json
  ```
- [ ] **Step 4: Append to `progress.md`:**
```
- Added catalog search/import CLI: `npm run catalog:search -- <country> <from>-<to> [genre]` discovers tracks via YouTube Music, enriches/tags them, and writes a reviewable tmp/*.json preview; `npm run catalog:import -- <file>` inserts approved rows (source=admin, deduped). Extracted searchYouTubeMusic into src/lib/youtube-music-search.ts. Validation: npm run test, tsc, lint (all pass).
```
- [ ] **Step 5: Commit**
```bash
git add progress.md
git commit -m "docs: note catalog search/import tool"
```

---

## Self-Review

**Spec coverage:**
- §3 commands + args → Tasks 3 (`parseArgs`), 5 (npm scripts). ✓
- §4 pipeline (search → enrich → classify → preview → import) → Tasks 1–4. ✓
- §5 reuse (`searchYouTubeMusic`, `enrichTrackMetadata`, catalog insert shape, dotenv) → Tasks 1, 3, 4. ✓
- §6 edge cases (rate limit sleep, empty results warn, dedupe, hand-edited JSON validation, tmp/ ignored) → Tasks 3, 4, 5. ✓
- §7 testing (query builder, classify, dedupe, import core) → Tasks 2, 4. ✓
- §8 file inventory → all tasks. ✓

**Deviation from spec (simpler):** category is computed inline as `category = genre/style` in the runner rather than calling `buildEnrichmentUpdate` (that helper is for null-filling an existing row; here rows are created fresh). Same rule, less indirection.

**Placeholder scan:** none — every step has complete code + exact commands.

**Type consistency:** `YearRange`, `SearchInput`, `EnrichedInfo`, `Candidate`, `CandidateStatus`, `parseYearRange`, `buildSearchQueries`, `classifyCandidate`, `dedupeByVideoId`, `searchYouTubeMusic`, `importCandidates`/`ImportSummary` are used consistently across tasks. The runner's `classifyCandidate(info, range)` passes `{year,country,genre,category}` matching `EnrichedInfo`. ✓
