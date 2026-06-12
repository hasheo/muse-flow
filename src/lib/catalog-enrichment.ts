import { db } from "@/lib/db";
import { buildEnrichmentUpdate, enrichTrackMetadata } from "@/lib/metadata-enrichment";

/**
 * Best-effort enrichment of a single catalog track. Fills only currently-null
 * fields; derives `category` from the discovered genre/style when empty so the
 * track becomes quiz-eligible. Never throws.
 */
export async function enrichCatalogTrack(catalogTrackId: string): Promise<void> {
  try {
    const track = await db.catalogTrack.findUnique({
      where: { id: catalogTrackId },
      select: {
        title: true,
        artist: true,
        category: true,
        genre: true,
        country: true,
        year: true,
        musicbrainzId: true,
      },
    });
    if (!track) return;

    const result = await enrichTrackMetadata(track.title, track.artist);
    const data = buildEnrichmentUpdate(track, result);

    if (Object.keys(data).length > 0) {
      await db.catalogTrack.update({ where: { id: catalogTrackId }, data });
    }
  } catch {
    // Best-effort: enrichment failures must never affect the caller.
  }
}
