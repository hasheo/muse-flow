// src/app/api/quiz/category/start/route.ts
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";

import { apiError, zodErrorDetails } from "@/lib/api-response";
import { authOptions } from "@/lib/auth";
import { enforcePlaylistWriteRateLimit } from "@/lib/api-security";
import { QUIZ_ANSWER_MODE_VALUES } from "@/lib/quiz-answer-mode";
import { QUIZ_DIFFICULTY_VALUES } from "@/lib/quiz-difficulty";
import {
  MIN_QUESTIONS,
  MIN_TRACKS_TO_START,
  categoryFilterSchema,
} from "@/lib/category-filter";
import { countMatching, pickRandomCatalogTracks } from "@/lib/category-catalog";
import { createCategorySessionToken } from "@/lib/category-session";

const ROUTE = "quiz-category-start";

const bodySchema = z
  .object({
    filter: categoryFilterSchema,
    difficulty: z.enum(QUIZ_DIFFICULTY_VALUES),
    answerMode: z.enum(QUIZ_ANSWER_MODE_VALUES),
    questionCount: z.number().int().min(MIN_QUESTIONS).max(500),
  })
  .strict();

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return apiError({ status: 401, code: "UNAUTHENTICATED", message: "Sign in required", log: { route: ROUTE } });
  }

  const rateLimited = await enforcePlaylistWriteRateLimit(request, session.user.id, "create-category-quiz");
  if (rateLimited) return rateLimited;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return apiError({ status: 400, code: "INVALID_BODY", message: "Invalid JSON body", log: { route: ROUTE } });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return apiError({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Invalid category quiz setup",
      details: zodErrorDetails(parsed.error),
      log: { route: ROUTE, userId: session.user.id },
    });
  }

  const { filter, difficulty, answerMode, questionCount } = parsed.data;

  try {
    const matched = await countMatching(filter);
    if (matched < MIN_TRACKS_TO_START) {
      return apiError({
        status: 409,
        code: "TOO_FEW_TRACKS",
        message: `Not enough tracks match this filter. Need at least ${MIN_TRACKS_TO_START}; found ${matched}. Broaden your filter.`,
        log: { route: ROUTE, userId: session.user.id },
      });
    }

    const count = Math.min(questionCount, matched);
    const tracks = await pickRandomCatalogTracks(filter, count);
    if (!tracks.length) {
      return apiError({ status: 409, code: "TOO_FEW_TRACKS", message: "No tracks matched this filter.", log: { route: ROUTE, userId: session.user.id } });
    }

    const token = createCategorySessionToken({
      userId: session.user.id,
      trackIds: tracks.map((track) => track.id),
      filter,
      difficulty,
      answerMode,
    });

    return NextResponse.json({ token, totalQuestions: tracks.length, tracks });
  } catch (error) {
    return apiError({
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
      message: "Failed to start category quiz",
      log: { route: ROUTE, userId: session.user.id, cause: error },
    });
  }
}
