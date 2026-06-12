import { beforeEach, expect, it, vi } from "vitest";

// Keep the real buildEnrichmentUpdate; only stub the network call.
vi.mock("@/lib/metadata-enrichment", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/metadata-enrichment")>();
  return { ...actual, enrichTrackMetadata: vi.fn() };
});

import { enrichTrackMetadata } from "@/lib/metadata-enrichment";
import { enrichUncategorized } from "../../../prisma/enrich-uncategorized";

beforeEach(() => vi.clearAllMocks());

const makeRow = (id: string, title: string) => ({
  id,
  title,
  artist: "Artist",
  category: null,
  genre: null,
  country: null,
  year: null,
  musicbrainzId: null,
});

it("updates only tracks that gain metadata and counts those that gain a category", async () => {
  const update = vi.fn().mockResolvedValue({});
  const client = {
    catalogTrack: { findMany: vi.fn().mockResolvedValue([makeRow("a", "T1"), makeRow("b", "T2")]), update },
  };

  vi.mocked(enrichTrackMetadata)
    .mockResolvedValueOnce({ year: 1999, country: "JP", genre: "J-Pop", musicbrainzId: "mb", confidence: 0.9, sources: ["musicbrainz"] } as never)
    .mockResolvedValueOnce({ year: null, country: null, genre: null, musicbrainzId: null, confidence: 0, sources: [] } as never);

  const summary = await enrichUncategorized(client as never);

  expect(summary).toEqual({ total: 2, updated: 1, categorized: 1 });
  expect(update).toHaveBeenCalledTimes(1);
  expect(update).toHaveBeenCalledWith({
    where: { id: "a" },
    data: { year: 1999, country: "JP", genre: "J-Pop", musicbrainzId: "mb", category: "J-Pop" },
  });
});

it("swallows per-track enrichment failures and keeps going", async () => {
  const update = vi.fn().mockResolvedValue({});
  const client = {
    catalogTrack: { findMany: vi.fn().mockResolvedValue([makeRow("a", "T1"), makeRow("b", "T2")]), update },
  };

  vi.mocked(enrichTrackMetadata)
    .mockRejectedValueOnce(new Error("network"))
    .mockResolvedValueOnce({ year: null, country: null, genre: "Anime", musicbrainzId: null, confidence: 0.55, sources: ["discogs"] } as never);

  const summary = await enrichUncategorized(client as never);

  expect(summary).toEqual({ total: 2, updated: 1, categorized: 1 });
  expect(update).toHaveBeenCalledWith({ where: { id: "b" }, data: { genre: "Anime", category: "Anime" } });
});
