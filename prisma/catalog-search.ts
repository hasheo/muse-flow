// prisma/catalog-search.ts
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";

import {
  buildSearchQueries,
  classifyCandidate,
  dedupeByTitleArtist,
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
  let limit = 60; // default max candidates per run
  let out = "";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--limit") limit = Number(argv[++i]);
    else if (a === "--query") { if (argv[i + 1] !== undefined) extraQueries.push(argv[++i]); }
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
    let unique = dedupeByTitleArtist(dedupeByVideoId(found));

    // 2. Drop ones already in the catalog
    const existing = await db.catalogTrack.findMany({
      where: { youtubeVideoId: { in: unique.map((t) => t.youtubeVideoId) } },
      select: { youtubeVideoId: true },
    });
    const existingIds = new Set(existing.map((e) => e.youtubeVideoId));
    const beforeDupes = unique.length;
    const fresh = unique.filter((t) => !existingIds.has(t.youtubeVideoId));
    const alreadyPresent = beforeDupes - fresh.length;
    unique = fresh.slice(0, args.limit);
    const overLimit = fresh.length - unique.length;
    console.log(`Found ${beforeDupes} unique tracks; ${alreadyPresent} already in catalog, ${overLimit} over --limit. Enriching ${unique.length}...`);

    // 3. Enrich + classify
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
        musicbrainzId: enriched.musicbrainzId,
        status: classifyCandidate(info, args.range, args.country),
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
    if (candidates.length === 0) {
      console.warn("No candidates — every result was already in the catalog or searches returned nothing. Try different --query phrases or a wider range.");
    }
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
