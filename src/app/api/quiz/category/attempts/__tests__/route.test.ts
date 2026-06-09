// src/app/api/quiz/category/attempts/__tests__/route.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/api-security", () => ({ enforcePlaylistWriteRateLimit: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/db", () => ({
  db: {
    catalogTrack: { findMany: vi.fn() },
    categoryAttempt: { create: vi.fn(), findMany: vi.fn() },
  },
}));

import { getServerSession } from "next-auth";
import { db } from "@/lib/db";
import { createCategorySessionToken } from "@/lib/category-session";
import { GET, POST } from "../route";

const SECRET = "test-secret-for-category-attempts-12345678";
const USER = "u1";
const mockSession = { user: { id: USER, name: "T", email: "t@e.com" } };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.QUIZ_SESSION_SECRET = SECRET;
  vi.mocked(getServerSession).mockResolvedValue(mockSession as never);
});

const makeToken = (trackIds = ["t1", "t2"], filter = { category: "J-Pop" }) =>
  createCategorySessionToken({ userId: USER, trackIds, filter, difficulty: "normal", answerMode: "typed" });

const postReq = (payload: unknown) =>
  new Request("http://localhost/api/quiz/category/attempts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

describe("POST", () => {
  it("returns 401 when not authenticated", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);
    expect((await POST(postReq({}))).status).toBe(401);
  });

  it("returns 401 for an invalid token", async () => {
    const res = await POST(postReq({ token: "aaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbb.cccccccccccccccccc", answers: [{ trackId: "t1", userAnswer: "x" }, { trackId: "t2", userAnswer: "y" }] }));
    expect(res.status).toBe(401);
  });

  it("returns 400 for duplicate answers", async () => {
    const res = await POST(postReq({ token: makeToken(), answers: [{ trackId: "t1", userAnswer: "x" }, { trackId: "t1", userAnswer: "x" }] }));
    expect(res.status).toBe(400);
  });

  it("returns 401 when token belongs to a different user", async () => {
    const token = createCategorySessionToken({ userId: "someone-else", trackIds: ["t1", "t2"], filter: { category: "J-Pop" }, difficulty: "normal", answerMode: "typed" });
    const res = await POST(postReq({ token, answers: [{ trackId: "t1", userAnswer: "x" }, { trackId: "t2", userAnswer: "y" }] }));
    expect(res.status).toBe(401);
  });

  it("returns 400 when answers are missing a track (coverage mismatch)", async () => {
    const res = await POST(postReq({ token: makeToken(["t1", "t2"]), answers: [{ trackId: "t1", userAnswer: "x" }] }));
    expect(res.status).toBe(400);
  });

  it("returns 400 when answers contain an unknown trackId", async () => {
    const res = await POST(postReq({ token: makeToken(["t1", "t2"]), answers: [{ trackId: "t1", userAnswer: "x" }, { trackId: "tX", userAnswer: "y" }] }));
    expect(res.status).toBe(400);
  });

  it("scores answers server-side and saves the attempt", async () => {
    vi.mocked(db.catalogTrack.findMany).mockResolvedValue([
      { id: "t1", title: "Bohemian Rhapsody" },
      { id: "t2", title: "Hotel California" },
    ] as never);
    vi.mocked(db.categoryAttempt.create).mockResolvedValue({ id: "ca1", score: 1, totalQuestions: 2 } as never);

    const res = await POST(postReq({
      token: makeToken(),
      answers: [
        { trackId: "t1", userAnswer: "Bohemian Rhapsody" }, // correct
        { trackId: "t2", userAnswer: "Wrong" }, // wrong
      ],
    }));

    expect(res.status).toBe(201);
    expect(vi.mocked(db.categoryAttempt.create)).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: USER,
          filterKey: "cat:j-pop",
          category: "J-Pop",
          score: 1,
          totalQuestions: 2,
          difficulty: "normal",
          answerMode: "typed",
        }),
      }),
    );
  });
});

describe("GET", () => {
  it("returns a deduped leaderboard (best per user) and user history", async () => {
    vi.mocked(db.categoryAttempt.findMany)
      .mockResolvedValueOnce([
        { id: "a", userId: "u1", score: 8, totalQuestions: 10, difficulty: "normal", answerMode: "typed", createdAt: new Date("2024-01-02"), user: { name: "One", email: "one@e.com" } },
        { id: "b", userId: "u1", score: 5, totalQuestions: 10, difficulty: "normal", answerMode: "typed", createdAt: new Date("2024-01-01"), user: { name: "One", email: "one@e.com" } },
      ] as never)
      .mockResolvedValueOnce([] as never);

    const res = await GET(new Request("http://localhost/api/quiz/category/attempts?category=J-Pop&difficulty=normal&answerMode=typed&totalQuestions=10"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.leaderboard).toHaveLength(1);
    expect(body.leaderboard[0].score).toBe(8);
  });

  it("returns 400 when totalQuestions is missing", async () => {
    const res = await GET(new Request("http://localhost/api/quiz/category/attempts?category=J-Pop&difficulty=normal&answerMode=typed"));
    expect(res.status).toBe(400);
  });
});
