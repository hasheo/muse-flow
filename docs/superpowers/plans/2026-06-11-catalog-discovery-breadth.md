# Catalog Discovery Breadth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dramatically widen catalog discovery — (A) localized + per-year song queries with a higher limit, and (B) a new `catalog:search-playlists` that finds YouTube Music playlists by query and ingests their tracks — both feeding the existing preview→import flow via a shared `runPreview` pipeline.

**Architecture:** Pure query/localization/classify helpers in `src/lib`; one shared `prisma/catalog-preview.ts` `runPreview()` (dedupe → catalog-dedupe → enrich → classify → preview file) that both the song-search and playlist-search runners call with a `mode` flag.

**Tech Stack:** TypeScript, `ytmusic-api` (`searchSongs`/`searchPlaylists`/`getPlaylistVideos`), Prisma 6, tsx, dotenv, vitest.

**Spec:** `docs/superpowers/specs/2026-06-11-catalog-discovery-breadth-design.md`

**Conventions / environment:**
- Branch `feat/category-quiz-mode`. DB reachable via `.env` (Neon) but unit tests mock it. Verify with `npx vitest run`, `npx tsc --noEmit`, `npm run lint`. Do NOT run build/e2e or the live catalog scripts (manual).
- `tsx` does NOT resolve the `@/` alias at runtime: `prisma/` scripts import app code via **relative** paths (`../src/lib/...`); **within `src/lib`, modules import each other relatively too** (e.g. `./catalog-localization`) so the runners can load them. Type-only `@/` imports are fine anywhere. Test files use `@/` (vitest resolves it).
- `prisma/` runners load `.env` via `import { config as loadEnv } from "dotenv"` called inside `main()`.

---

### Task 1: Localization map — `src/lib/catalog-localization.ts`

**Files:**
- Create: `src/lib/catalog-localization.ts`
- Test: `src/lib/__tests__/catalog-localization.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/__tests__/catalog-localization.test.ts
import { describe, expect, it } from "vitest";

import { localizedPlaylistQueries, localizedSongQueries } from "@/lib/catalog-localization";

describe("localizedSongQueries", () => {
  it("expands per-year song templates for a mapped country", () => {
    const q = localizedSongQueries("Indonesia", { from: 2000, to: 2002 });
    expect(q).toContain("lagu Indonesia 2000");
    expect(q).toContain("lagu Indonesia 2002");
    expect(q).toContain("lagu pop Indonesia 2001");
  });
  it("returns [] for an unmapped country", () => {
    expect(localizedSongQueries("Narnia", { from: 2000, to: 2010 })).toEqual([]);
  });
  it("skips per-year expansion for very wide ranges (>12 years)", () => {
    const q = localizedSongQueries("Indonesia", { from: 1990, to: 2010 });
    expect(q).toEqual([]); // all song templates are per-year
  });
});

describe("localizedPlaylistQueries", () => {
  it("expands decade-level playlist templates for a mapped country", () => {
    const q = localizedPlaylistQueries("Indonesia", { from: 2000, to: 2009 });
    expect(q).toContain("lagu Indonesia 2000an");
    expect(q).toContain("tembang kenangan 2000an");
  });
  it("returns [] for an unmapped country", () => {
    expect(localizedPlaylistQueries("Narnia", { from: 2000, to: 2009 })).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it (fails)** — `npx vitest run src/lib/__tests__/catalog-localization.test.ts`.

- [ ] **Step 3: Implement**

```ts
// src/lib/catalog-localization.ts
import type { YearRange } from "./catalog-search";

type CountryLocalization = {
  /** Per-year song-search phrases. Placeholders: {country} {year}. */
  songTemplates: string[];
  /** Decade-level playlist-search phrases. Placeholders: {country} {decade}. */
  playlistTemplates: string[];
};

// Extensible: add more countries over time.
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

function fill(template: string, vars: { country: string; year?: number; decade?: number }): string {
  return template
    .replace(/\{country\}/g, vars.country)
    .replace(/\{year\}/g, vars.year !== undefined ? String(vars.year) : "")
    .replace(/\{decade\}/g, vars.decade !== undefined ? String(vars.decade) : "")
    .replace(/\s+/g, " ")
    .trim();
}

export function localizedSongQueries(country: string, range: YearRange): string[] {
  const loc = LOCALIZATION[country.trim().toLowerCase()];
  if (!loc) return [];
  const out: string[] = [];
  const perYear = range.to - range.from <= 12;
  for (const tpl of loc.songTemplates) {
    if (tpl.includes("{year}")) {
      if (perYear) for (let y = range.from; y <= range.to; y++) out.push(fill(tpl, { country, year: y }));
    } else {
      out.push(fill(tpl, { country }));
    }
  }
  return [...new Set(out.filter(Boolean))];
}

export function localizedPlaylistQueries(country: string, range: YearRange): string[] {
  const loc = LOCALIZATION[country.trim().toLowerCase()];
  if (!loc) return [];
  const out: string[] = [];
  for (let decade = Math.floor(range.from / 10) * 10; decade <= range.to; decade += 10) {
    for (const tpl of loc.playlistTemplates) out.push(fill(tpl, { country, decade }));
  }
  return [...new Set(out.filter(Boolean))];
}
```

- [ ] **Step 4: Run it (passes)** — `npx vitest run src/lib/__tests__/catalog-localization.test.ts`.

- [ ] **Step 5: Commit**
```bash
git add src/lib/catalog-localization.ts src/lib/__tests__/catalog-localization.test.ts
git commit -m "feat(catalog): add localization map (per-year song + decade playlist queries)"
```

---

### Task 2: Query widening + playlist queries + playlist classifier — `src/lib/catalog-search.ts`

**Files:**
- Modify: `src/lib/catalog-search.ts`
- Test: `src/lib/__tests__/catalog-search.test.ts` (extend)

- [ ] **Step 1: Extend the test** — append to `src/lib/__tests__/catalog-search.test.ts`:

```ts
// add to imports at top:
//   import { buildPlaylistSearchQueries, classifyForPlaylist } from "@/lib/catalog-search";

describe("buildSearchQueries widening", () => {
  it("adds per-year generics and localized song queries for a mapped country", () => {
    const q = buildSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2010 } });
    expect(q).toContain("Indonesia songs 2003");          // per-year generic
    expect(q).toContain("lagu Indonesia 2005");           // localized song query
    expect(new Set(q).size).toBe(q.length);               // deduped
  });
  it("uses per-decade instead of per-year for wide ranges", () => {
    const q = buildSearchQueries({ country: "Indonesia", range: { from: 1990, to: 2010 } });
    expect(q).not.toContain("Indonesia songs 1991");
    expect(q).toContain("best Indonesia songs 1990s");
    expect(q).toContain("best Indonesia songs 2000s");
  });
});

describe("buildPlaylistSearchQueries", () => {
  it("builds decade-level + localized playlist phrases, deduped", () => {
    const q = buildPlaylistSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2009 }, genre: "pop" });
    expect(q).toContain("lagu Indonesia 2000an");
    expect(q).toContain("best Indonesia songs 2000s");
    expect(q).toContain("Indonesia pop 2000s");
    expect(new Set(q).size).toBe(q.length);
  });
  it("appends --query extras", () => {
    const q = buildPlaylistSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2009 }, extraQueries: ["lagu nostalgia"] });
    expect(q).toContain("lagu nostalgia");
  });
});

describe("classifyForPlaylist", () => {
  it("ok iff a category is present", () => {
    expect(classifyForPlaylist({ year: null, country: null, genre: "Pop", category: "Pop" })).toBe("ok");
    expect(classifyForPlaylist({ year: 2005, country: "ID", genre: null, category: null })).toBe("low-confidence");
  });
});
```

- [ ] **Step 2: Run it (fails)** — `npx vitest run src/lib/__tests__/catalog-search.test.ts` (new exports/behavior missing).

- [ ] **Step 3: Implement** — in `src/lib/catalog-search.ts`:

Add the import at the top:
```ts
import { localizedPlaylistQueries, localizedSongQueries } from "./catalog-localization";
```

Replace `buildSearchQueries` with the widened version:
```ts
export function buildSearchQueries(input: SearchInput): string[] {
  const { country, range, genre, extraQueries = [] } = input;
  const decade = Math.floor(range.from / 10) * 10;
  const queries = [
    `${country} songs ${range.from}-${range.to}`,
    `best ${country} songs ${decade}s`,
  ];
  if (range.to - range.from <= 12) {
    for (let y = range.from; y <= range.to; y++) queries.push(`${country} songs ${y}`);
  } else {
    for (let d = decade; d <= range.to; d += 10) queries.push(`best ${country} songs ${d}s`);
  }
  if (genre) queries.push(`${country} ${genre} hits`);
  queries.push(...localizedSongQueries(country, range));
  queries.push(...extraQueries);
  return [...new Set(queries.map((q) => q.trim()).filter(Boolean))];
}
```

Add `buildPlaylistSearchQueries` (next to `buildSearchQueries`):
```ts
export function buildPlaylistSearchQueries(input: SearchInput): string[] {
  const { country, range, genre, extraQueries = [] } = input;
  const decade = Math.floor(range.from / 10) * 10;
  const queries = [
    `best ${country} songs ${decade}s`,
    `${country} songs ${decade}s playlist`,
    ...localizedPlaylistQueries(country, range),
  ];
  if (genre) queries.push(`${country} ${genre} ${decade}s`);
  queries.push(...extraQueries);
  return [...new Set(queries.map((q) => q.trim()).filter(Boolean))];
}
```

Add `classifyForPlaylist` (next to `classifyCandidate`):
```ts
export function classifyForPlaylist(enriched: EnrichedInfo): CandidateStatus {
  return enriched.category ? "ok" : "low-confidence";
}
```

- [ ] **Step 4: Run it (passes)** — `npx vitest run src/lib/__tests__/catalog-search.test.ts` and `npx tsc --noEmit`.

- [ ] **Step 5: Commit**
```bash
git add src/lib/catalog-search.ts src/lib/__tests__/catalog-search.test.ts
git commit -m "feat(catalog): widen song queries + add playlist queries + playlist classifier"
```

---

### Task 3: `searchYouTubeMusicPlaylists` helper

**Files:**
- Modify: `src/lib/youtube-music-search.ts`

- [ ] **Step 1: Add the helper** — append to `src/lib/youtube-music-search.ts` (reusing the existing `getYTMusic` singleton in that file):

```ts
/** Search YouTube Music for playlists; returns minimal { playlistId, name } records. */
export async function searchYouTubeMusicPlaylists(
  query: string,
  limit = 20,
): Promise<{ playlistId: string; name: string }[]> {
  const ytmusic = await getYTMusic();
  const playlists = await ytmusic.searchPlaylists(query);
  return playlists
    .slice(0, limit)
    .flatMap((p) => (p.playlistId ? [{ playlistId: p.playlistId, name: p.name }] : []));
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean. (`searchPlaylists(query): Promise<PlaylistDetailed[]>` with `playlistId`/`name` is part of `ytmusic-api`'s types — confirmed.)

- [ ] **Step 3: Commit**
```bash
git add src/lib/youtube-music-search.ts
git commit -m "feat(catalog): add searchYouTubeMusicPlaylists helper"
```

---

### Task 4: Shared pipeline `runPreview` + refactor the song-search runner

**Files:**
- Create: `prisma/catalog-preview.ts`
- Modify: `prisma/catalog-search.ts`

- [ ] **Step 1: Create `prisma/catalog-preview.ts`** (extracted verbatim from the current `catalog-search.ts` main(), parameterized by `mode`):

```ts
// prisma/catalog-preview.ts
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PrismaClient } from "@prisma/client";

import {
  classifyCandidate,
  classifyForPlaylist,
  dedupeByTitleArtist,
  dedupeByVideoId,
  type Candidate,
  type YearRange,
} from "../src/lib/catalog-search";
import { enrichTrackMetadata } from "../src/lib/metadata-enrichment";

export type DiscoveredTrack = {
  youtubeVideoId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
};

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runPreview(
  db: Pick<PrismaClient, "catalogTrack">,
  tracks: DiscoveredTrack[],
  opts: { country: string; range?: YearRange; genre?: string; mode: "search" | "playlist"; limit: number; out: string },
): Promise<{ candidates: Candidate[]; out: string }> {
  let unique = dedupeByTitleArtist(dedupeByVideoId(tracks));

  const existing = await db.catalogTrack.findMany({
    where: { youtubeVideoId: { in: unique.map((t) => t.youtubeVideoId) } },
    select: { youtubeVideoId: true },
  });
  const existingIds = new Set(existing.map((e) => e.youtubeVideoId));
  const beforeDupes = unique.length;
  const fresh = unique.filter((t) => !existingIds.has(t.youtubeVideoId));
  const alreadyPresent = beforeDupes - fresh.length;
  unique = fresh.slice(0, opts.limit);
  const overLimit = fresh.length - unique.length;
  console.log(`Found ${beforeDupes} unique tracks; ${alreadyPresent} already in catalog, ${overLimit} over --limit. Enriching ${unique.length}...`);

  const candidates: Candidate[] = [];
  for (let i = 0; i < unique.length; i++) {
    const t = unique[i];
    let enriched = {
      year: null as number | null,
      country: null as string | null,
      genre: null as string | null,
      musicbrainzId: null as string | null,
    };
    try {
      const result = await enrichTrackMetadata(t.title, t.artist);
      enriched = { year: result.year, country: result.country, genre: result.genre, musicbrainzId: result.musicbrainzId };
    } catch {
      // best-effort
    }
    const genre = enriched.genre ?? opts.genre ?? null;
    const category = enriched.genre ?? opts.genre ?? null; // category = genre/style
    const country = enriched.country ?? opts.country;
    const info = { year: enriched.year, country, genre, category };
    const status =
      opts.mode === "playlist" ? classifyForPlaylist(info) : classifyCandidate(info, opts.range!, opts.country);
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
      musicbrainzId: enriched.musicbrainzId,
      status,
      enrichedCountry: enriched.country,
      enrichedYear: enriched.year,
    });
    if ((i + 1) % 10 === 0) console.log(`  enriched ${i + 1}/${unique.length}`);
    if (i < unique.length - 1) await sleep(1100); // MusicBrainz politeness
  }

  mkdirSync(path.dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, JSON.stringify(candidates, null, 2), "utf8");
  console.log(`\n  #  status          year  country     category        title — artist`);
  candidates.forEach((c, i) => {
    const idx = String(i + 1).padStart(3);
    const status = c.status.padEnd(15);
    const year = String(c.year ?? "?").padStart(4);
    const country = String(c.country ?? "?").padEnd(11);
    const category = String(c.category ?? "?").padEnd(15);
    console.log(`${idx}  ${status} ${year}  ${country} ${category} ${c.title} — ${c.artist}`);
  });
  if (candidates.length === 0) {
    console.warn("No candidates — every result was already in the catalog or discovery returned nothing.");
  }
  const okCount = candidates.filter((c) => c.status === "ok").length;
  console.log(`\nPreview written to ${opts.out} (${candidates.length} candidates, ${okCount} marked "ok").`);
  console.log(`Review/prune the file, then: npm run catalog:import -- ${opts.out}`);
  return { candidates, out: opts.out };
}
```

- [ ] **Step 2: Refactor `prisma/catalog-search.ts`** to delegate to `runPreview` and bump the default limit. Replace the file's imports + `main()` so it reads:

Imports (top of file) — remove `mkdirSync`/`writeFileSync`/`path`/`enrichTrackMetadata`/`classifyCandidate`/`dedupe*`/`type Candidate` (now in `runPreview`); keep/adjust to:
```ts
import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";

import { buildSearchQueries, parseYearRange, type SearchInput } from "../src/lib/catalog-search";
import { searchYouTubeMusic } from "../src/lib/youtube-music-search";
import { runPreview, type DiscoveredTrack } from "./catalog-preview";
```
Keep `parseArgs` but change the default: `let limit = 150;` (and the fallback `if (!Number.isFinite(limit) || limit <= 0) limit = 150;`). Keep the rest of `parseArgs` and the run-guard.

Replace `main()` with:
```ts
async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const db = new PrismaClient();
  try {
    const queries = buildSearchQueries(args);
    console.log(`Searching YouTube Music with ${queries.length} queries...`);
    const found: DiscoveredTrack[] = [];
    for (const q of queries) {
      try {
        found.push(...(await searchYouTubeMusic(q)));
      } catch (error) {
        console.warn(`  query failed: "${q}" (${error instanceof Error ? error.message : error})`);
      }
    }
    await runPreview(db, found, { country: args.country, range: args.range, genre: args.genre, mode: "search", limit: args.limit, out: args.out });
  } finally {
    await db.$disconnect();
  }
}
```
(The `sleep` helper and the old enrich/preview block are deleted — they now live in `runPreview`.)

- [ ] **Step 3: Typecheck + run the existing catalog tests**

Run: `npx tsc --noEmit` (clean) and `npx vitest run src/lib/__tests__/catalog-search.test.ts src/lib/__tests__/catalog-import.test.ts src/lib/__tests__/catalog-localization.test.ts` (all pass).

- [ ] **Step 4: Commit**
```bash
git add prisma/catalog-preview.ts prisma/catalog-search.ts
git commit -m "refactor(catalog): extract shared runPreview; song search delegates to it (limit 150)"
```

---

### Task 5: Playlist-search runner — `prisma/catalog-search-playlists.ts`

**Files:**
- Create: `prisma/catalog-search-playlists.ts`

- [ ] **Step 1: Implement**

```ts
// prisma/catalog-search-playlists.ts
import path from "node:path";

import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";

import { buildPlaylistSearchQueries, parseYearRange, type SearchInput } from "../src/lib/catalog-search";
import { fetchPlaylistTracks } from "../src/lib/youtube-playlist";
import { searchYouTubeMusicPlaylists } from "../src/lib/youtube-music-search";
import { runPreview, type DiscoveredTrack } from "./catalog-preview";

type Args = SearchInput & { limit: number; out: string; playlists: number };

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const extraQueries: string[] = [];
  let limit = 150;
  let playlists = 6;
  let out = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--limit") limit = Number(argv[++i]);
    else if (a === "--playlists") playlists = Number(argv[++i]);
    else if (a === "--query") { if (argv[i + 1] !== undefined) extraQueries.push(argv[++i]); }
    else if (a === "--out") out = argv[++i];
    else positional.push(a);
  }
  const [country, rangeStr, genre] = positional;
  if (!country || !rangeStr) {
    throw new Error('Usage: catalog:search-playlists -- <country> <from>-<to> [genre] [--playlists K] [--limit N] [--query "..."]');
  }
  const range = parseYearRange(rangeStr);
  if (!Number.isFinite(limit) || limit <= 0) limit = 150;
  if (!Number.isFinite(playlists) || playlists <= 0) playlists = 6;
  if (!out) out = path.join("tmp", `catalog-candidates-playlists-${country}-${range.from}-${range.to}.json`);
  return { country, range, genre, extraQueries, limit, out, playlists };
}

async function main() {
  loadEnv();
  const args = parseArgs(process.argv.slice(2));
  const db = new PrismaClient();
  try {
    const queries = buildPlaylistSearchQueries(args);
    console.log(`Searching YouTube Music for playlists with ${queries.length} queries...`);
    const byId = new Map<string, string>(); // playlistId -> name
    for (const q of queries) {
      try {
        for (const p of await searchYouTubeMusicPlaylists(q)) {
          if (!byId.has(p.playlistId)) byId.set(p.playlistId, p.name);
        }
      } catch (error) {
        console.warn(`  playlist query failed: "${q}" (${error instanceof Error ? error.message : error})`);
      }
    }
    const chosen = [...byId.entries()].slice(0, args.playlists);
    if (!chosen.length) {
      console.warn("No playlists found. Try a wider range or --query phrases.");
      return;
    }
    console.log(`Ingesting ${chosen.length} playlist(s):`);
    chosen.forEach(([id, name]) => console.log(`  • ${name} (${id})`));

    const tracks: DiscoveredTrack[] = [];
    for (const [id] of chosen) {
      try {
        for (const v of await fetchPlaylistTracks(id)) {
          tracks.push({
            youtubeVideoId: v.youtubeVideoId,
            title: v.title,
            artist: v.artist,
            album: "",
            duration: v.duration,
            cover: v.cover,
          });
        }
      } catch (error) {
        console.warn(`  failed to fetch playlist ${id} (${error instanceof Error ? error.message : error})`);
      }
    }

    await runPreview(db, tracks, { country: args.country, genre: args.genre, mode: "playlist", limit: args.limit, out: args.out });
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && process.argv[1].includes("catalog-search-playlists")) {
  void main();
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 3: Commit**
```bash
git add prisma/catalog-search-playlists.ts
git commit -m "feat(catalog): add catalog:search-playlists (playlist search + ingest)"
```

---

### Task 6: npm script + full verification + progress note

**Files:**
- Modify: `package.json`, `progress.md`

- [ ] **Step 1: Add the npm script** — in `package.json` `scripts`, after `catalog:import`:
```json
"catalog:search-playlists": "tsx prisma/catalog-search-playlists.ts"
```

- [ ] **Step 2: Full verification**

Run: `npm run test` → all pass.
Run: `npx tsc --noEmit` → clean.
Run: `npm run lint` → 0 errors (only the 2 pre-existing `track-list.tsx` warnings).

- [ ] **Step 3: NOT runnable as a CI gate** — the live `catalog:search` / `catalog:search-playlists` runs (YouTube Music + MusicBrainz + Neon) are manual ops. Usage:
```
npm run catalog:search -- Indonesia 2000-2010 pop                  # widened song search
npm run catalog:search-playlists -- Indonesia 2000-2010 pop        # playlist search + ingest
# review/prune the tmp/*.json, then:
npm run catalog:import -- <file>
```

- [ ] **Step 4: Append to `progress.md`:**
```
- Widened catalog discovery: catalog:search now uses per-year + localized (built-in country map, seed Indonesia) queries with a higher default limit (150); new `npm run catalog:search-playlists -- <country> <from>-<to> [genre]` searches YouTube Music for matching playlists and ingests their tracks (trust mode). Shared runPreview pipeline (prisma/catalog-preview.ts) feeds the existing preview→import flow. Validation: npm run test, tsc, lint (all pass).
```

- [ ] **Step 5: Commit**
```bash
git add package.json progress.md
git commit -m "docs(catalog): add catalog:search-playlists script + note discovery breadth"
```

---

## Self-Review

**Spec coverage:**
- §4 localization map + `localizedSong/PlaylistQueries` → Task 1. ✓
- §4 `buildSearchQueries` widening (per-year + localized + decade fallback) → Task 2. ✓
- §4 default limit 150 → Task 4. ✓
- §5 `buildPlaylistSearchQueries` + `searchYouTubeMusicPlaylists` + the playlist runner (search → top-K → fetch → runPreview, trust mode) → Tasks 2, 3, 5. ✓
- §5 `classifyForPlaylist` → Task 2. ✓
- §6 shared `runPreview` (modes) → Task 4. ✓
- §7 reuse (`fetchPlaylistTracks`, `enrichTrackMetadata`, dedupes) → Tasks 4, 5. ✓
- §9 testing (localization, widening, playlist queries, playlist classifier) → Tasks 1, 2. ✓
- §10 file inventory → all tasks. ✓

**Placeholder scan:** none — complete code in every step.

**Type consistency:** `YearRange`/`SearchInput`/`EnrichedInfo`/`Candidate`/`CandidateStatus`, `localizedSongQueries`/`localizedPlaylistQueries`, `buildSearchQueries`/`buildPlaylistSearchQueries`/`classifyForPlaylist`, `searchYouTubeMusicPlaylists` (`{playlistId,name}[]`), `runPreview(db, tracks, {country,range?,genre?,mode,limit,out})`, `DiscoveredTrack` are used consistently. The relative-vs-`@/` import rule (within `src/lib` relative; runners relative; tests `@/`) is applied. Search-runner's `searchYouTubeMusic` returns `Track[]` which is assignable to `DiscoveredTrack[]` (superset). ✓

**Note:** `catalog-localization.ts` imports `type { YearRange }` from `./catalog-search` (type-only — no runtime cycle), and `catalog-search.ts` imports the localization value helpers from `./catalog-localization` (relative, so tsx resolves them when the runner loads `catalog-search`).
