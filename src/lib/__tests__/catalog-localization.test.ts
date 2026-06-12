// src/lib/__tests__/catalog-localization.test.ts
import { describe, expect, it } from "vitest";

import { localizedPlaylistQueries, localizedSongQueries } from "@/lib/catalog-localization";

describe("localizedSongQueries", () => {
  it("expands per-year song templates for a mapped country", () => {
    const q = localizedSongQueries("Indonesia", { from: 2000, to: 2002 });
    expect(q).toContain("lagu Indonesia 2000");
    expect(q).toContain("lagu Indonesia 2002");
    expect(q).toContain("lagu pop Indonesia 2001");
  });
  it("returns [] for an unmapped country", () => {
    expect(localizedSongQueries("Narnia", { from: 2000, to: 2010 })).toEqual([]);
  });
  it("skips per-year expansion for very wide ranges (>12 years)", () => {
    const q = localizedSongQueries("Indonesia", { from: 1990, to: 2010 });
    expect(q).toEqual([]); // all song templates are per-year
  });
});

describe("localizedPlaylistQueries", () => {
  it("expands decade-level playlist templates for a mapped country", () => {
    const q = localizedPlaylistQueries("Indonesia", { from: 2000, to: 2009 });
    expect(q).toContain("lagu Indonesia 2000an");
    expect(q).toContain("tembang kenangan 2000an");
  });
  it("returns [] for an unmapped country", () => {
    expect(localizedPlaylistQueries("Narnia", { from: 2000, to: 2009 })).toEqual([]);
  });
});
