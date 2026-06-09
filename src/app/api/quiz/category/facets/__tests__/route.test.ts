// src/app/api/quiz/category/facets/__tests__/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/category-catalog", () => ({ getCategoryFacets: vi.fn() }));

import { getServerSession } from "next-auth";
import { getCategoryFacets } from "@/lib/category-catalog";
import { GET } from "../route";

const mockSession = { user: { id: "u1", name: "T", email: "t@e.com" } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(mockSession as never);
});

it("returns 401 when not authenticated", async () => {
  vi.mocked(getServerSession).mockResolvedValue(null);
  const res = await GET();
  expect(res.status).toBe(401);
});

it("returns the facets payload", async () => {
  vi.mocked(getCategoryFacets).mockResolvedValue({
    categories: [{ value: "J-Pop", count: 5 }],
    genres: [],
    countries: [],
    years: { min: 1980, max: 2020 },
  } as never);
  const res = await GET();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.categories[0].value).toBe("J-Pop");
});
