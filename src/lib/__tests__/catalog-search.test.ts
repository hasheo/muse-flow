// src/lib/__tests__/catalog-search.test.ts
import { describe, expect, it } from "vitest";

import {
  buildSearchQueries,
  classifyCandidate,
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

describe("classifyCandidate", () => {
  const range = { from: 2000, to: 2010 };
  it("ok when year is in range and a category was derived", () => {
    expect(classifyCandidate({ year: 2005, country: "ID", genre: "Pop", category: "Pop" }, range)).toBe("ok");
  });
  it("low-confidence when year is out of range", () => {
    expect(classifyCandidate({ year: 2018, country: "ID", genre: "Pop", category: "Pop" }, range)).toBe("low-confidence");
  });
  it("low-confidence when year is unknown", () => {
    expect(classifyCandidate({ year: null, country: "ID", genre: "Pop", category: "Pop" }, range)).toBe("low-confidence");
  });
  it("low-confidence when no category was derived", () => {
    expect(classifyCandidate({ year: 2005, country: "ID", genre: null, category: null }, range)).toBe("low-confidence");
  });
  it("ignores genre; only category matters for ok", () => {
    const range = { from: 2000, to: 2010 };
    expect(classifyCandidate({ year: 2005, country: null, genre: "Pop", category: null }, range)).toBe("low-confidence");
    expect(classifyCandidate({ year: 2005, country: null, genre: null, category: "Pop" }, range)).toBe("ok");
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
