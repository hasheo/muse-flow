import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
  db: { catalogTrack: { count: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() } },
}));

import { db } from "@/lib/db";
import { pickDistractorTitles, pickRandomCatalogTrack } from "@/lib/survival-catalog";

beforeEach(() => vi.clearAllMocks());

it("pickRandomCatalogTrack requires a category and applies excludes", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(0 as never);
  await pickRandomCatalogTrack(["a"]);
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: { not: null }, id: { notIn: ["a"] } } });
});

it("pickRandomCatalogTrack restricts to a chosen category", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(0 as never);
  await pickRandomCatalogTrack([], "J-Pop");
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: "J-Pop" } });
});

it("pickDistractorTitles requires a category", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(0 as never);
  await pickDistractorTitles("c1", 3);
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: { not: null }, id: { not: "c1" } } });
});

it("pickDistractorTitles restricts to a chosen category", async () => {
  vi.mocked(db.catalogTrack.count).mockResolvedValue(0 as never);
  await pickDistractorTitles("c1", 3, "Anime");
  expect(db.catalogTrack.count).toHaveBeenCalledWith({ where: { category: "Anime", id: { not: "c1" } } });
});
