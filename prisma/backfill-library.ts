import { PrismaClient } from "@prisma/client";
import { config as loadEnv } from "dotenv";

type BackfillClient = Pick<PrismaClient, "playlistTrack" | "catalogTrack">;

export type BackfillSummary = { created: number; linked: number; skipped: number };

/**
 * Idempotent backfill: for every PlaylistTrack not yet linked to the canonical
 * library, reuse (by youtubeVideoId) or create a CatalogTrack (source="user")
 * and set catalogTrackId. Already-linked rows are never touched, so re-running
 * is safe.
 */
export async function backfillLibrary(client: BackfillClient): Promise<BackfillSummary> {
  const unlinked = await client.playlistTrack.findMany({
    where: { catalogTrackId: null },
    select: {
      id: true,
      youtubeVideoId: true,
      title: true,
      artist: true,
      album: true,
      duration: true,
      cover: true,
      addedById: true,
    },
  });

  let created = 0;
  let linked = 0;
  let skipped = 0;

  for (const pt of unlinked) {
    if (!pt.youtubeVideoId) {
      skipped++;
      continue;
    }

    const existing = await client.catalogTrack.findUnique({
      where: { youtubeVideoId: pt.youtubeVideoId },
      select: { id: true },
    });

    let catalogTrackId: string;
    if (existing) {
      catalogTrackId = existing.id;
      linked++;
    } else {
      const row = await client.catalogTrack.create({
        data: {
          title: pt.title,
          artist: pt.artist,
          album: pt.album,
          duration: pt.duration,
          cover: pt.cover,
          youtubeVideoId: pt.youtubeVideoId,
          source: "user",
          addedById: pt.addedById ?? undefined,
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
  loadEnv(); // load DATABASE_URL from .env
  const db = new PrismaClient();
  try {
    const summary = await backfillLibrary(db);
    console.log(
      `Backfill complete: created=${summary.created} linked=${summary.linked} skipped=${summary.skipped}`,
    );
  } finally {
    await db.$disconnect();
  }
}

// Run only when executed directly (tsx), not when imported by tests.
if (process.argv[1] && process.argv[1].includes("backfill-library")) {
  void main();
}
