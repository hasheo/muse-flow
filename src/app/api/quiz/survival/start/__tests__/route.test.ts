import { beforeEach, expect, it, vi } from "vitest";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/survival-catalog", () => ({ pickRandomCatalogTrack: vi.fn(), pickDistractorTitles: vi.fn() }));

import { getServerSession } from "next-auth";
import { pickDistractorTitles, pickRandomCatalogTrack } from "@/lib/survival-catalog";
import { verifySurvivalSessionToken } from "@/lib/survival-session";
import { POST } from "../route";

const track = { id: "t1", title: "Song", artist: "A", album: "", duration: 200, cover: "", youtubeVideoId: "yt1" };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.QUIZ_SESSION_SECRET = "test-secret-survival-start-1234567890";
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: "u1" } } as never);
  vi.mocked(pickDistractorTitles).mockResolvedValue([] as never);
});

const req = (body: unknown) =>
  new Request("http://localhost/api/quiz/survival/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

it("returns 401 when not authenticated", async () => {
  vi.mocked(getServerSession).mockResolvedValue(null);
  const res = await POST(req({ difficulty: "normal", answerMode: "typed" }) as never);
  expect(res.status).toBe(401);
});

it("passes the chosen category to selection and into the token", async () => {
  vi.mocked(pickRandomCatalogTrack).mockResolvedValue(track as never);
  const res = await POST(req({ difficulty: "normal", answerMode: "typed", category: "J-Pop" }) as never);
  expect(res.status).toBe(200);
  expect(pickRandomCatalogTrack).toHaveBeenCalledWith([], "J-Pop");
  const json = await res.json();
  const verified = verifySurvivalSessionToken(json.token);
  expect(verified.valid).toBe(true);
  if (verified.valid) expect(verified.payload.category).toBe("J-Pop");
});

it("defaults to all categories when none is given (passes null)", async () => {
  vi.mocked(pickRandomCatalogTrack).mockResolvedValue(track as never);
  await POST(req({ difficulty: "normal", answerMode: "typed" }) as never);
  expect(pickRandomCatalogTrack).toHaveBeenCalledWith([], null);
});

it("passes the category to distractor selection in multiple-choice mode", async () => {
  vi.mocked(pickRandomCatalogTrack).mockResolvedValue(track as never);
  const res = await POST(req({ difficulty: "normal", answerMode: "multiple_choice", category: "Anime" }) as never);
  expect(res.status).toBe(200);
  expect(pickDistractorTitles).toHaveBeenCalledWith("t1", 3, "Anime");
});

it("409 when no categorized track matches", async () => {
  vi.mocked(pickRandomCatalogTrack).mockResolvedValue(null as never);
  const res = await POST(req({ difficulty: "normal", answerMode: "typed" }) as never);
  expect(res.status).toBe(409);
});
