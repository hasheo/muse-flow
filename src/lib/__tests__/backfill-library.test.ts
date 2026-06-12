import { expect, it, vi } from "vitest";

import { backfillLibrary } from "../../../prisma/backfill-library";

type UnlinkedTrack = {
  id: string;
  youtubeVideoId: string | null;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  addedById: string | null;
};

function makeClient(unlinked: UnlinkedTrack[], existingByYt: Record<string, string> = {}) {
  return {
    playlistTrack: {
      findMany: vi.fn().mockResolvedValue(unlinked),
      update: vi.fn().mockResolvedValue({}),
    },
    catalogTrack: {
      findUnique: vi.fn(({ where }: { where: { youtubeVideoId: string } }) =>
        Promise.resolve(existingByYt[where.youtubeVideoId] ? { id: existingByYt[where.youtubeVideoId] } : null),
      ),
      create: vi.fn(({ data }: { data: { youtubeVideoId: string } }) =>
        Promise.resolve({ id: `new-${data.youtubeVideoId}` }),
      ),
    },
  };
}

it("links unlinked tracks, creating library rows when missing", async () => {
  const client = makeClient(
    [
      { id: "pt1", youtubeVideoId: "yt1", title: "A", artist: "x", album: "", duration: 100, cover: "", addedById: "u1" },
      { id: "pt2", youtubeVideoId: "yt2", title: "B", artist: "y", album: "", duration: 100, cover: "", addedById: null },
    ],
    { yt2: "adminCat2" },
  );

  const summary = await backfillLibrary(client as never);

  expect(client.catalogTrack.create).toHaveBeenCalledTimes(1); // only yt1 missing
  expect(client.catalogTrack.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ youtubeVideoId: "yt1", source: "user" }) }),
  );
  expect(client.playlistTrack.update).toHaveBeenCalledWith({ where: { id: "pt1" }, data: { catalogTrackId: "new-yt1" } });
  expect(client.playlistTrack.update).toHaveBeenCalledWith({ where: { id: "pt2" }, data: { catalogTrackId: "adminCat2" } });
  expect(summary).toEqual({ created: 1, linked: 1, skipped: 0 });
});

it("skips tracks without a youtubeVideoId", async () => {
  const client = makeClient([
    { id: "pt3", youtubeVideoId: null, title: "C", artist: "z", album: "", duration: 100, cover: "", addedById: null },
  ]);
  const summary = await backfillLibrary(client as never);
  expect(summary).toEqual({ created: 0, linked: 0, skipped: 1 });
  expect(client.playlistTrack.update).not.toHaveBeenCalled();
});

it("is a no-op on an already fully-linked library", async () => {
  const client = makeClient([]);
  const summary = await backfillLibrary(client as never);
  expect(summary).toEqual({ created: 0, linked: 0, skipped: 0 });
  expect(client.catalogTrack.create).not.toHaveBeenCalled();
  expect(client.playlistTrack.update).not.toHaveBeenCalled();
});
