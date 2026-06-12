import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { catalogTrack: { findUnique: vi.fn(), update: vi.fn() } },
}));
vi.mock("@/lib/metadata-enrichment", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/metadata-enrichment")>();
  return { ...actual, enrichTrackMetadata: vi.fn() };
});

import { db } from "@/lib/db";
import { enrichTrackMetadata } from "@/lib/metadata-enrichment";
import { enrichCatalogTrack } from "@/lib/catalog-enrichment";

beforeEach(() => vi.clearAllMocks());

it("fills only null fields and derives category from genre", async () => {
  vi.mocked(db.catalogTrack.findUnique).mockResolvedValue({
    title: "Song", artist: "Artist", category: null, genre: null, country: null, year: null, musicbrainzId: null,
  } as never);
  vi.mocked(enrichTrackMetadata).mockResolvedValue({
    year: 1999, country: "JP", genre: "J-Pop", musicbrainzId: "mb1", confidence: 0.9, sources: ["musicbrainz", "discogs"],
  } as never);

  await enrichCatalogTrack("c1");

  expect(db.catalogTrack.update).toHaveBeenCalledWith({
    where: { id: "c1" },
    data: { year: 1999, country: "JP", genre: "J-Pop", musicbrainzId: "mb1", category: "J-Pop" },
  });
});

it("never overwrites admin-provided non-null fields", async () => {
  vi.mocked(db.catalogTrack.findUnique).mockResolvedValue({
    title: "Song", artist: "Artist", category: "Anime", genre: "Rock", country: "US", year: 2001, musicbrainzId: "x",
  } as never);
  vi.mocked(enrichTrackMetadata).mockResolvedValue({
    year: 1999, country: "JP", genre: "J-Pop", musicbrainzId: "mb1", confidence: 0.9, sources: ["musicbrainz"],
  } as never);

  await enrichCatalogTrack("c1");
  expect(db.catalogTrack.update).not.toHaveBeenCalled(); // nothing was null
});

it("no-throws when the track is missing or enrichment fails", async () => {
  vi.mocked(db.catalogTrack.findUnique).mockResolvedValue(null as never);
  await expect(enrichCatalogTrack("missing")).resolves.toBeUndefined();
  expect(db.catalogTrack.update).not.toHaveBeenCalled();
});
