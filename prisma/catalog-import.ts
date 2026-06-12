// prisma/catalog-import.ts
import { readFileSync } from "node:fs";

import { Prisma, PrismaClient } from "@prisma/client";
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
    musicbrainzId: z.string().nullable().optional(),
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
          album: e.album,
          duration: e.duration,
          cover: e.cover,
          youtubeVideoId: e.youtubeVideoId,
          year: e.year ?? null,
          country: e.country ?? null,
          genre: e.genre ?? null,
          category: e.category ?? null,
          musicbrainzId: e.musicbrainzId ?? null,
          source: "admin",
        },
      });
      created++;
    } catch (error) {
      // Unique race → skip; anything else → a genuine failure, surface it.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        skipped++;
      } else {
        console.warn(`  failed to import ${e.youtubeVideoId}: ${error instanceof Error ? error.message : String(error)}`);
        invalid++;
      }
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
