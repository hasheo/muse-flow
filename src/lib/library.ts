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
