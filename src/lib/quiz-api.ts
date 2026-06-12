import type { QuizDifficulty } from "@/lib/quiz-difficulty";
import type { QuizAnswerMode } from "@/lib/quiz-answer-mode";
import {
  type PlaylistDetailResponse,
  type QuizAttemptAnswer,
  type QuizAttemptItem,
  type ApiErrorPayload,
  type CategoryFacets,
  type CategoryFilterInput,
  type CategoryLeaderboardResponse,
  type CategoryStartResponse,
  QuizAttemptSaveError,
} from "@/lib/quiz-types";

export async function fetchPlaylistTracks(playlistId: string) {
  const response = await fetch(`/api/playlists/${playlistId}`, { cache: "no-store" });
  const payload = (await response.json()) as PlaylistDetailResponse;

  if (!response.ok) {
    throw new Error(payload.message || "Failed to load playlist tracks");
  }

  return payload;
}

export async function saveQuizAttempt(payload: {
  playlistId: string;
  difficulty: QuizDifficulty;
  answerMode: QuizAnswerMode;
  quizSessionToken: string;
  answers: QuizAttemptAnswer[];
}) {
  const response = await fetch("/api/quiz/attempts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const parsed = (await response.json()) as ApiErrorPayload;
  if (!response.ok) {
    throw new QuizAttemptSaveError(parsed);
  }
}

export function isTokenExpiredError(error: unknown) {
  return error instanceof QuizAttemptSaveError && error.code === "UNAUTHORIZED" && error.reason === "Token expired";
}

export async function fetchQuizAttempts(playlistId: string) {
  const response = await fetch(`/api/quiz/attempts?playlistId=${encodeURIComponent(playlistId)}`, {
    cache: "no-store",
  });
  const parsed = (await response.json()) as {
    leaderboard?: QuizAttemptItem[];
    userHistory?: QuizAttemptItem[];
    message?: string;
  };
  if (!response.ok) {
    throw new Error(parsed.message || "Failed to load quiz attempts.");
  }
  return {
    leaderboard: parsed.leaderboard ?? [],
    userHistory: parsed.userHistory ?? [],
  };
}

function categoryFilterParams(filter: CategoryFilterInput): URLSearchParams {
  const params = new URLSearchParams();
  if (filter.category) params.set("category", filter.category);
  if (filter.genre) params.set("genre", filter.genre);
  if (filter.country) params.set("country", filter.country);
  if (filter.yearFrom != null) params.set("yearFrom", String(filter.yearFrom));
  if (filter.yearTo != null) params.set("yearTo", String(filter.yearTo));
  return params;
}

export async function fetchCategoryFacets(): Promise<CategoryFacets> {
  const response = await fetch("/api/quiz/category/facets", { cache: "no-store" });
  const parsed = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((parsed as { message?: string }).message || "Failed to load categories.");
  return parsed as CategoryFacets;
}

export async function fetchCategoryCount(filter: CategoryFilterInput): Promise<number> {
  const response = await fetch(`/api/quiz/category/count?${categoryFilterParams(filter).toString()}`, { cache: "no-store" });
  const parsed = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((parsed as { message?: string }).message || "Failed to count tracks.");
  return (parsed as { count: number }).count;
}

export async function startCategoryQuiz(input: {
  filter: CategoryFilterInput;
  difficulty: QuizDifficulty;
  answerMode: QuizAnswerMode;
  questionCount: number;
}): Promise<CategoryStartResponse> {
  const response = await fetch("/api/quiz/category/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const parsed = await response.json();
  if (!response.ok) throw new Error(parsed.message || "Failed to start category quiz.");
  return parsed as CategoryStartResponse;
}

export async function submitCategoryAttempt(input: { token: string; answers: QuizAttemptAnswer[] }): Promise<void> {
  const response = await fetch("/api/quiz/category/attempts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    const parsed = await response.json().catch(() => ({}));
    throw new Error((parsed as { message?: string }).message || "Failed to save attempt.");
  }
}

export async function fetchCategoryLeaderboard(input: {
  filter: CategoryFilterInput;
  difficulty: QuizDifficulty;
  answerMode: QuizAnswerMode;
  totalQuestions: number;
}): Promise<CategoryLeaderboardResponse> {
  const params = categoryFilterParams(input.filter);
  params.set("difficulty", input.difficulty);
  params.set("answerMode", input.answerMode);
  params.set("totalQuestions", String(input.totalQuestions));
  const response = await fetch(`/api/quiz/category/attempts?${params.toString()}`, { cache: "no-store" });
  const parsed = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((parsed as { message?: string }).message || "Failed to load leaderboard.");
  return {
    leaderboard: (parsed as CategoryLeaderboardResponse).leaderboard ?? [],
    userHistory: (parsed as CategoryLeaderboardResponse).userHistory ?? [],
  };
}
