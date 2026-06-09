// src/app/api/quiz/category/count/__tests__/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/category-catalog", () => ({ countMatching: vi.fn() }));

import { getServerSession } from "next-auth";
import { countMatching } from "@/lib/category-catalog";
import { GET } from "../route";

const mockSession = { user: { id: "u1", name: "T", email: "t@e.com" } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(mockSession as never);
});

it("returns 401 when not authenticated", async () => {
  vi.mocked(getServerSession).mockResolvedValue(null);
  const res = await GET(new Request("http://localhost/api/quiz/category/count"));
  expect(res.status).toBe(401);
});

it("returns the matching count for a valid filter", async () => {
  vi.mocked(countMatching).mockResolvedValue(12 as never);
  const res = await GET(new Request("http://localhost/api/quiz/category/count?category=J-Pop"));
  expect(res.status).toBe(200);
  expect((await res.json()).count).toBe(12);
  expect(countMatching).toHaveBeenCalledWith({ category: "J-Pop" });
});

it("returns 400 for an invalid year range", async () => {
  const res = await GET(new Request("http://localhost/api/quiz/category/count?yearFrom=2000&yearTo=1990"));
  expect(res.status).toBe(400);
});
