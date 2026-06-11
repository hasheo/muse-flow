// src/lib/__tests__/catalog-import.test.ts
import { expect, it, vi } from "vitest";

import { Prisma } from "@prisma/client";

import { importCandidates } from "../../../prisma/catalog-import";

function makeClient(existingIds: string[] = []) {
  return {
    catalogTrack: {
      findUnique: vi.fn(({ where }: { where: { youtubeVideoId: string } }) =>
        Promise.resolve(existingIds.includes(where.youtubeVideoId) ? { id: "x" } : null),
      ),
      create: vi.fn(({ data }: { data: { youtubeVideoId: string } }) => Promise.resolve({ id: `new-${data.youtubeVideoId}` })),
    },
  };
}

const valid = {
  youtubeVideoId: "v1",
  title: "Song",
  artist: "Artist",
  album: "",
  duration: 200,
  cover: "https://x/y.jpg",
  year: 2005,
  country: "ID",
  genre: "Pop",
  category: "Pop",
  musicbrainzId: "mb1",
};

it("inserts valid new entries with source=admin", async () => {
  const client = makeClient();
  const summary = await importCandidates(client as never, [valid]);
  expect(summary).toEqual({ created: 1, skipped: 0, invalid: 0 });
  expect(client.catalogTrack.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ youtubeVideoId: "v1", source: "admin", category: "Pop", musicbrainzId: "mb1" }) }),
  );
});

it("skips entries already in the catalog", async () => {
  const client = makeClient(["v1"]);
  const summary = await importCandidates(client as never, [valid]);
  expect(summary).toEqual({ created: 0, skipped: 1, invalid: 0 });
  expect(client.catalogTrack.create).not.toHaveBeenCalled();
});

it("counts invalid entries and inserts the rest", async () => {
  const client = makeClient();
  const summary = await importCandidates(client as never, [valid, { title: "missing fields" }]);
  expect(summary).toEqual({ created: 1, skipped: 0, invalid: 1 });
});

it("treats a P2002 unique-violation on create as skipped (race)", async () => {
  const client = makeClient(); // findUnique returns null → reaches create
  client.catalogTrack.create = vi.fn().mockRejectedValue(
    new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" }),
  );
  const summary = await importCandidates(client as never, [valid]);
  expect(summary).toEqual({ created: 0, skipped: 1, invalid: 0 });
});

it("counts a genuine create error as invalid", async () => {
  const client = makeClient();
  client.catalogTrack.create = vi.fn().mockRejectedValue(new Error("connection lost"));
  const summary = await importCandidates(client as never, [valid]);
  expect(summary).toEqual({ created: 0, skipped: 0, invalid: 1 });
});
