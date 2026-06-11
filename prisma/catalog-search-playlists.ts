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
