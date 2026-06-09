// src/app/api/quiz/category/start/__tests__/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/api-security", () => ({ enforcePlaylistWriteRateLimit: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/category-catalog", () => ({ countMatching: vi.fn(), pickRandomCatalogTracks: vi.fn() }));

import { getServerSession } from "next-auth";
import { countMatching, pickRandomCatalogTracks } from "@/lib/category-catalog";
import { verifyCategorySessionToken } from "@/lib/category-session";
import { POST } from "../route";

const SECRET = "test-secret-for-category-start-tests-12345678";
const mockSession = { user: { id: "u1", name: "T", email: "t@e.com" } };

const makeTrack = (id: string, title: string) => ({
  id,
  title,
  artist: "a",
  album: "",
  duration: 100,
  cover: "",
  sourceType: "youtube" as const,
  youtubeVideoId: `yt-${id}`,
});

const body = (overrides: Record<string, unknown> = {}) =>
  new Request("http://localhost/api/quiz/category/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filter: { category: "J-Pop" },
      difficulty: "normal",
      answerMode: "typed",
      questionCount: 10,
      ...overrides,
    }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.QUIZ_SESSION_SECRET = SECRET;
  vi.mocked(getServerSession).mockResolvedValue(mockSession as never);
});

it("returns 401 when not authenticated", async () => {
  vi.mocked(getServerSession).mockResolvedValue(null);
  expect((await POST(body())).status).toBe(401);
});

it("returns 409 when too few tracks match", async () => {
  vi.mocked(countMatching).mockResolvedValue(2 as never);
  const res = await POST(body());
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe("TOO_FEW_TRACKS");
});

it("caps totalQuestions to the matched count and returns a valid token", async () => {
  vi.mocked(countMatching).mockResolvedValue(6 as never);
  vi.mocked(pickRandomCatalogTracks).mockResolvedValue(
    [makeTrack("a", "A"), makeTrack("b", "B"), makeTrack("c", "C"), makeTrack("d", "D"), makeTrack("e", "E"), makeTrack("f", "F")] as never,
  );
  const res = await POST(body({ questionCount: 100 }));
  expect(res.status).toBe(200);
  const json = await res.json();
  expect(json.totalQuestions).toBe(6);
  expect(json.tracks).toHaveLength(6);
  const verified = verifyCategorySessionToken(json.token);
  expect(verified.valid).toBe(true);
  if (verified.valid) {
    expect(verified.payload.trackIds).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(pickRandomCatalogTracks).toHaveBeenCalledWith({ category: "J-Pop" }, 6);
  }
});

it("returns 400 for an invalid body", async () => {
  expect((await POST(body({ questionCount: 1 }))).status).toBe(400); // below MIN_QUESTIONS
});
