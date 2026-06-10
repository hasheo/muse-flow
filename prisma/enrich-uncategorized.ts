import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";

import { buildEnrichmentUpdate, enrichTrackMetadata } from "../src/lib/metadata-enrichment";

type EnrichClient = Pick<PrismaClient, "catalogTrack">;

export type EnrichPassSummary = { total: number; updated: number; categorized: number };

/**
 * Enrich every catalog track that has no category yet (e.g. user tracks linked
 * by the backfill). Calls the metadata pipeline per track and applies the shared
 * fill rule. `sleepMs` spaces requests to respect MusicBrainz's ~1 req/sec limit.
 * Per-track failures are swallowed so one bad lookup never aborts the pass.
 */
export async function enrichUncategorized(
  client: EnrichClient,
  opts: { sleepMs?: number; onProgress?: (done: number, total: number, categorized: number) => void } = {},
): Promise<EnrichPassSummary> {
  const rows = await client.catalogTrack.findMany({
    where: { category: null },
    select: {
      id: true,
      title: true,
      artist: true,
      category: true,
      genre: true,
      country: true,
      year: true,
      musicbrainzId: true,
    },
  });

  let updated = 0;
  let categorized = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    try {
      const result = await enrichTrackMetadata(row.title, row.artist);
      const data = buildEnrichmentUpdate(row, result);
      if (Object.keys(data).length > 0) {
        await client.catalogTrack.update({ where: { id: row.id }, data });
        updated++;
        if (data.category) categorized++;
      }
    } catch {
      // Best-effort per track.
    }
    opts.onProgress?.(i + 1, rows.length, categorized);
    if (opts.sleepMs && i < rows.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, opts.sleepMs));
    }
  }

  return { total: rows.length, updated, categorized };
}

// Runner (ignored by the unit test, which imports enrichUncategorized directly).
async function main() {
  loadEnv(); // load DATABASE_URL + DISCOGS_TOKEN (genre source) from .env
  const db = new PrismaClient();
  try {
    const summary = await enrichUncategorized(db, {
      sleepMs: 1100, // MusicBrainz asks for <= 1 req/sec
      onProgress: (done, total, categorized) => {
        if (done % 20 === 0 || done === total) {
          console.log(`  ${done}/${total} processed, ${categorized} categorized`);
        }
      },
    });
    console.log(
      `Enrichment complete: ${summary.categorized}/${summary.total} now categorized (${summary.updated} rows updated).`,
    );
  } finally {
    await db.$disconnect();
  }
}

if (process.argv[1] && process.argv[1].includes("enrich-uncategorized")) {
  void main();
}
