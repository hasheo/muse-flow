import { db } from "@/lib/db";
import { enrichTrackMetadata } from "@/lib/metadata-enrichment";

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

    const data: {
      year?: number;
      country?: string;
      genre?: string;
      musicbrainzId?: string;
      category?: string;
    } = {};
    if (track.year === null && result.year !== null) data.year = result.year;
    if (track.country === null && result.country !== null) data.country = result.country;
    if (track.genre === null && result.genre !== null) data.genre = result.genre;
    if (track.musicbrainzId === null && result.musicbrainzId !== null) data.musicbrainzId = result.musicbrainzId;
    // Eligibility fix: the genre/style is the J-Pop/Anime "vibe".
    if (track.category === null && result.genre !== null) data.category = result.genre;

    if (Object.keys(data).length > 0) {
      await db.catalogTrack.update({ where: { id: catalogTrackId }, data });
    }
  } catch {
    // Best-effort: enrichment failures must never affect the caller.
  }
}
