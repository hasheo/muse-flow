// src/lib/__tests__/category-catalog.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: {
    catalogTrack: {
      count: vi.fn(),
      findMany: vi.fn(),
      groupBy: vi.fn(),
      aggregate: vi.fn(),
    },
  },
}));

import { db } from "@/lib/db";
import { countMatching, getCategoryFacets, pickRandomCatalogTracks } from "@/lib/category-catalog";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("countMatching", () => {
  it("counts catalog tracks using the built where clause", async () => {
    vi.mocked(db.catalogTrack.count).mockResolvedValue(7 as never);
    const total = await countMatching({ category: "J-Pop" });
    expect(total).toBe(7);
    expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: "J-Pop" } });
  });

  it("restricts to categorized tracks (eligibleWhere) when no category is selected", async () => {
    vi.mocked(db.catalogTrack.count).mockResolvedValue(3 as never);
    await countMatching({});
    expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: { not: null } } });
  });

  it("keeps a selected category (still non-null)", async () => {
    vi.mocked(db.catalogTrack.count).mockResolvedValue(1 as never);
    await countMatching({ category: "J-Pop" });
    expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: "J-Pop" } });
  });
});

describe("pickRandomCatalogTracks", () => {
  it("returns at most n distinct tracks mapped to the Track shape", async () => {
    vi.mocked(db.catalogTrack.findMany)
      .mockResolvedValueOnce([{ id: "a" }, { id: "b" }] as never) // id-only query — exactly n=2 so shuffle always yields both
      .mockResolvedValueOnce([
        { id: "a", title: "A", artist: "x", album: "", duration: 100, cover: "", youtubeVideoId: "ya" },
        { id: "b", title: "B", artist: "y", album: "", duration: 120, cover: "", youtubeVideoId: "yb" },
      ] as never);
    const tracks = await pickRandomCatalogTracks({ category: "J-Pop" }, 2);
    expect(tracks.length).toBeLessThanOrEqual(2);
    expect(tracks.every((t) => t.sourceType === "youtube")).toBe(true);
    expect(tracks.map((t) => t.id).sort()).toEqual(["a", "b"]);
  });

  it("returns an empty array when nothing matches", async () => {
    vi.mocked(db.catalogTrack.findMany).mockResolvedValueOnce([] as never);
    expect(await pickRandomCatalogTracks({}, 5)).toEqual([]);
  });
});

describe("getCategoryFacets", () => {
  it("shapes groupBy + aggregate results", async () => {
    vi.mocked(db.catalogTrack.groupBy)
      .mockResolvedValueOnce([{ category: "J-Pop", _count: { _all: 5 } }] as never)
      .mockResolvedValueOnce([{ genre: "rock", _count: { _all: 3 } }] as never)
      .mockResolvedValueOnce([{ country: "JP", _count: { _all: 8 } }] as never);
    vi.mocked(db.catalogTrack.aggregate).mockResolvedValue({ _min: { year: 1980 }, _max: { year: 2020 } } as never);

    const facets = await getCategoryFacets();
    expect(facets.categories).toEqual([{ value: "J-Pop", count: 5 }]);
    expect(facets.genres).toEqual([{ value: "rock", count: 3 }]);
    expect(facets.countries).toEqual([{ value: "JP", count: 8 }]);
    expect(facets.years).toEqual({ min: 1980, max: 2020 });
  });
});
