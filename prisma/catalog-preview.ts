// prisma/catalog-preview.ts
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { PrismaClient } from "@prisma/client";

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
  if (opts.mode === "search" && !opts.range) {
    throw new Error("runPreview: range is required for mode='search'");
  }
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
    // The genre arg seeds search queries; only in search mode does it also serve as a tag fallback.
    const genreFallback = opts.mode === "search" ? opts.genre ?? null : null;
    const genre = enriched.genre ?? genreFallback;
    const category = enriched.genre ?? genreFallback; // category = genre/style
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
