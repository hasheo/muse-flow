// prisma/catalog-search.ts
import path from "node:path";

import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";

import { buildSearchQueries, parseYearRange, type SearchInput } from "../src/lib/catalog-search";
import { searchYouTubeMusic } from "../src/lib/youtube-music-search";
import { runPreview, type DiscoveredTrack } from "./catalog-preview";

type Args = SearchInput & { limit: number; out: string };

function parseArgs(argv: string[]): Args {
  const positional: string[] = [];
  const extraQueries: string[] = [];
  let limit = 150; // default max candidates per run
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
  if (!Number.isFinite(limit) || limit <= 0) limit = 150;
  if (!out) out = path.join("tmp", `catalog-candidates-${country}-${range.from}-${range.to}.json`);
  return { country, range, genre, extraQueries, limit, out };
}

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

if (process.argv[1] && process.argv[1].includes("catalog-search")) {
  void main();
}
