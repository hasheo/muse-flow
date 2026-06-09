// src/lib/__tests__/category-filter.test.ts
import { describe, expect, it } from "vitest";

import {
  buildCatalogWhere,
  buildFilterKey,
  categoryFilterSchema,
  rawFilterFromSearchParams,
} from "@/lib/category-filter";

describe("buildFilterKey", () => {
  it("returns empty string for an empty filter", () => {
    expect(buildFilterKey({})).toBe("");
  });

  it("normalizes values to lowercase and is deterministic", () => {
    expect(buildFilterKey({ category: "J-Pop" })).toBe("cat:j-pop");
  });

  it("sorts parts so the key is order-independent", () => {
    const key = buildFilterKey({ country: "JP", category: "J-Pop", yearFrom: 1990, yearTo: 1999 });
    expect(key).toBe("cat:j-pop&cou:jp&yr:1990-1999");
  });

  it("encodes an open-ended year range", () => {
    expect(buildFilterKey({ yearFrom: 2000 })).toBe("yr:2000-");
    expect(buildFilterKey({ yearTo: 2010 })).toBe("yr:-2010");
  });

  it("encodes a genre-only filter", () => {
    expect(buildFilterKey({ genre: "Rock" })).toBe("gen:rock");
  });

  it("sorts category and genre parts deterministically", () => {
    expect(buildFilterKey({ category: "J-Pop", genre: "Rock" })).toBe("cat:j-pop&gen:rock");
  });
});

describe("buildCatalogWhere", () => {
  it("maps simple fields to exact equality", () => {
    expect(buildCatalogWhere({ category: "J-Pop", genre: "rock", country: "JP" })).toEqual({
      category: "J-Pop",
      genre: "rock",
      country: "JP",
    });
  });

  it("maps a year range to gte/lte", () => {
    expect(buildCatalogWhere({ yearFrom: 1990, yearTo: 1999 })).toEqual({
      year: { gte: 1990, lte: 1999 },
    });
  });

  it("returns an empty where for an empty filter", () => {
    expect(buildCatalogWhere({})).toEqual({});
  });
});

describe("categoryFilterSchema", () => {
  it("rejects yearFrom greater than yearTo", () => {
    const result = categoryFilterSchema.safeParse({ yearFrom: 2000, yearTo: 1990 });
    expect(result.success).toBe(false);
  });

  it("accepts a valid filter", () => {
    expect(categoryFilterSchema.safeParse({ category: "Anime", yearFrom: 1990, yearTo: 1999 }).success).toBe(true);
  });
});

describe("rawFilterFromSearchParams", () => {
  it("extracts present fields and coerces years to numbers", () => {
    const sp = new URLSearchParams("category=J-Pop&yearFrom=1990&yearTo=1999");
    expect(rawFilterFromSearchParams(sp)).toEqual({ category: "J-Pop", yearFrom: 1990, yearTo: 1999 });
  });

  it("omits absent fields", () => {
    expect(rawFilterFromSearchParams(new URLSearchParams(""))).toEqual({});
  });
});
