// src/lib/__tests__/catalog-search.test.ts
import { describe, expect, it } from "vitest";

import {
  buildPlaylistSearchQueries,
  buildSearchQueries,
  classifyCandidate,
  classifyForPlaylist,
  countryMatches,
  dedupeByTitleArtist,
  dedupeByVideoId,
  parseYearRange,
} from "@/lib/catalog-search";

describe("parseYearRange", () => {
  it("parses a valid range", () => {
    expect(parseYearRange("2000-2010")).toEqual({ from: 2000, to: 2010 });
  });
  it("rejects malformed input", () => {
    expect(() => parseYearRange("2000")).toThrow();
    expect(() => parseYearRange("abcd-2010")).toThrow();
  });
  it("rejects from > to", () => {
    expect(() => parseYearRange("2010-2000")).toThrow();
  });
});

describe("buildSearchQueries", () => {
  it("builds country/range queries and dedupes", () => {
    const q = buildSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2010 } });
    expect(q).toContain("Indonesia songs 2000-2010");
    expect(new Set(q).size).toBe(q.length);
  });
  it("adds a genre query and extra phrases", () => {
    const q = buildSearchQueries({ country: "Japan", range: { from: 2010, to: 2019 }, genre: "anime", extraQueries: ["best anime openings"] });
    expect(q).toContain("Japan anime hits");
    expect(q).toContain("best anime openings");
  });
  it("uses the decade start for the decade phrase", () => {
    const q = buildSearchQueries({ country: "Indonesia", range: { from: 1995, to: 2005 } });
    expect(q).toContain("best Indonesia songs 1990s");
  });
});

describe("countryMatches", () => {
  it("matches an ISO-2 code to the requested country name", () => {
    expect(countryMatches("Indonesia", "ID")).toBe(true);
  });
  it("matches when both are the country name", () => {
    expect(countryMatches("Indonesia", "Indonesia")).toBe(true);
  });
  it("rejects a clearly different country (ISO or name)", () => {
    expect(countryMatches("Indonesia", "MY")).toBe(false);
    expect(countryMatches("Indonesia", "IN")).toBe(false);
    expect(countryMatches("Indonesia", "Germany")).toBe(false);
  });
  it("treats null/empty and worldwide markers as indeterminate (no penalty)", () => {
    expect(countryMatches("Indonesia", null)).toBe(true);
    expect(countryMatches("Indonesia", "")).toBe(true);
    expect(countryMatches("Indonesia", "XW")).toBe(true);
  });
  it("handles multi-word country names via substring (Korea ↔ KR)", () => {
    expect(countryMatches("Korea", "KR")).toBe(true);
  });
});

describe("classifyCandidate", () => {
  const range = { from: 2000, to: 2010 };
  it("ok when year in range, category derived, and country matches", () => {
    expect(classifyCandidate({ year: 2005, country: "ID", genre: "Pop", category: "Pop" }, range, "Indonesia")).toBe("ok");
  });
  it("low-confidence when year is out of range", () => {
    expect(classifyCandidate({ year: 2018, country: "ID", genre: "Pop", category: "Pop" }, range, "Indonesia")).toBe("low-confidence");
  });
  it("low-confidence when year is unknown", () => {
    expect(classifyCandidate({ year: null, country: "ID", genre: "Pop", category: "Pop" }, range, "Indonesia")).toBe("low-confidence");
  });
  it("low-confidence when no category was derived", () => {
    expect(classifyCandidate({ year: 2005, country: "ID", genre: null, category: null }, range, "Indonesia")).toBe("low-confidence");
  });
  it("low-confidence when the enriched country is a different country", () => {
    expect(classifyCandidate({ year: 2005, country: "MY", genre: "Pop", category: "Pop" }, range, "Indonesia")).toBe("low-confidence");
    expect(classifyCandidate({ year: 2008, country: "Germany", genre: "House", category: "House" }, range, "Indonesia")).toBe("low-confidence");
  });
  it("ok when the country is indeterminate (null/worldwide)", () => {
    expect(classifyCandidate({ year: 2005, country: null, genre: "Pop", category: "Pop" }, range, "Indonesia")).toBe("ok");
    expect(classifyCandidate({ year: 2005, country: "XW", genre: "Pop", category: "Pop" }, range, "Indonesia")).toBe("ok");
  });
  it("ignores genre; only category (plus year/country) matters for ok", () => {
    expect(classifyCandidate({ year: 2005, country: null, genre: "Pop", category: null }, range, "Indonesia")).toBe("low-confidence");
    expect(classifyCandidate({ year: 2005, country: null, genre: null, category: "Pop" }, range, "Indonesia")).toBe("ok");
  });
});

describe("dedupeByVideoId", () => {
  it("keeps first occurrence of each videoId", () => {
    const out = dedupeByVideoId([
      { youtubeVideoId: "a", n: 1 },
      { youtubeVideoId: "b", n: 2 },
      { youtubeVideoId: "a", n: 3 },
    ]);
    expect(out.map((x) => x.n)).toEqual([1, 2]);
  });
  it("returns empty for empty input", () => {
    expect(dedupeByVideoId([])).toEqual([]);
  });
});

describe("dedupeByTitleArtist", () => {
  it("collapses the same song across different uploads (case/punctuation-insensitive)", () => {
    const out = dedupeByTitleArtist([
      { youtubeVideoId: "a", title: "Sephia", artist: "Sheila On 7" },
      { youtubeVideoId: "b", title: "Sephia!", artist: "sheila on 7" },
    ]);
    expect(out.map((x) => x.youtubeVideoId)).toEqual(["a"]);
  });
  it("keeps same-title songs by different artists", () => {
    const out = dedupeByTitleArtist([
      { youtubeVideoId: "a", title: "Hello", artist: "Adele" },
      { youtubeVideoId: "b", title: "Hello", artist: "Someone Else" },
    ]);
    expect(out).toHaveLength(2);
  });
});

describe("buildSearchQueries widening", () => {
  it("adds per-year generics and localized song queries for a mapped country", () => {
    const q = buildSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2010 } });
    expect(q).toContain("Indonesia songs 2003");          // per-year generic
    expect(q).toContain("lagu Indonesia 2005");           // localized song query
    expect(new Set(q).size).toBe(q.length);               // deduped
  });
  it("uses per-decade instead of per-year for wide ranges", () => {
    const q = buildSearchQueries({ country: "Indonesia", range: { from: 1990, to: 2010 } });
    expect(q).not.toContain("Indonesia songs 1991");
    expect(q).toContain("best Indonesia songs 1990s");
    expect(q).toContain("best Indonesia songs 2000s");
  });
});

describe("buildPlaylistSearchQueries", () => {
  it("builds decade-level + localized playlist phrases, deduped", () => {
    const q = buildPlaylistSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2009 }, genre: "pop" });
    expect(q).toContain("lagu Indonesia 2000an");
    expect(q).toContain("best Indonesia songs 2000s");
    expect(q).toContain("Indonesia pop 2000s");
    expect(new Set(q).size).toBe(q.length);
  });
  it("appends extra query phrases", () => {
    const q = buildPlaylistSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2009 }, extraQueries: ["lagu nostalgia"] });
    expect(q).toContain("lagu nostalgia");
  });
  it("covers each decade in a multi-decade range", () => {
    const q = buildPlaylistSearchQueries({ country: "Indonesia", range: { from: 2000, to: 2019 } });
    expect(q).toContain("best Indonesia songs 2000s");
    expect(q).toContain("Indonesia songs 2010s playlist");
    expect(q).toContain("lagu Indonesia 2010an");
  });
});

describe("classifyForPlaylist", () => {
  it("ok when a category is present", () => {
    expect(classifyForPlaylist({ year: null, country: null, genre: "Pop", category: "Pop" })).toBe("ok");
  });
  it("low-confidence when no category", () => {
    expect(classifyForPlaylist({ year: 2005, country: "ID", genre: null, category: null })).toBe("low-confidence");
  });
});
