import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { catalogTrack: { findUnique: vi.fn(), create: vi.fn() } },
}));

import { db } from "@/lib/db";
import { eligibleWhere, getOrCreateLibraryTrack } from "@/lib/library";

const input = {
  youtubeVideoId: "yt-1",
  title: "Song",
  artist: "Artist",
  album: "",
  duration: 200,
  cover: "https://x/y.jpg",
  userId: "u1",
};

beforeEach(() => vi.clearAllMocks());

describe("eligibleWhere", () => {
  it("requires a non-null category", () => {
    expect(eligibleWhere).toEqual({ category: { not: null } });
  });
});

describe("getOrCreateLibraryTrack", () => {
  it("reuses an existing library row (no create)", async () => {
    vi.mocked(db.catalogTrack.findUnique).mockResolvedValue({ id: "c1", category: "J-Pop" } as never);
    const result = await getOrCreateLibraryTrack(input);
    expect(result).toEqual({ track: { id: "c1", category: "J-Pop" }, created: false });
    expect(db.catalogTrack.create).not.toHaveBeenCalled();
  });

  it("creates a user-sourced row when missing", async () => {
    vi.mocked(db.catalogTrack.findUnique).mockResolvedValue(null as never);
    vi.mocked(db.catalogTrack.create).mockResolvedValue({ id: "c2", category: null } as never);
    const result = await getOrCreateLibraryTrack(input);
    expect(result).toEqual({ track: { id: "c2", category: null }, created: true });
    expect(db.catalogTrack.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ youtubeVideoId: "yt-1", source: "user", addedById: "u1" }) }),
    );
  });

  it("recovers from a unique-constraint race (P2002)", async () => {
    vi.mocked(db.catalogTrack.findUnique)
      .mockResolvedValueOnce(null as never)
      .mockResolvedValueOnce({ id: "c3", category: null } as never);
    vi.mocked(db.catalogTrack.create).mockRejectedValue(new Error("Unique constraint failed P2002"));
    const result = await getOrCreateLibraryTrack(input);
    expect(result).toEqual({ track: { id: "c3", category: null }, created: false });
  });
});
