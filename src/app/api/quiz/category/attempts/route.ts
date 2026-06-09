// src/app/api/quiz/category/attempts/route.ts
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";

import { apiError, zodErrorDetails } from "@/lib/api-response";
import { authOptions } from "@/lib/auth";
import { enforcePlaylistWriteRateLimit } from "@/lib/api-security";
import { db } from "@/lib/db";
import { isQuizAnswerCorrect } from "@/lib/quiz-text";
import { getUserDisplayName } from "@/lib/user-display";
import { QUIZ_ANSWER_MODE_VALUES } from "@/lib/quiz-answer-mode";
import { QUIZ_DIFFICULTY_VALUES } from "@/lib/quiz-difficulty";
import {
  buildFilterKey,
  categoryFilterSchema,
  rawFilterFromSearchParams,
} from "@/lib/category-filter";
import { verifyCategorySessionToken } from "@/lib/category-session";

const ROUTE = "quiz-category-attempts";

const postSchema = z
  .object({
    token: z.string().min(32).max(8192),
    answers: z
      .array(z.object({ trackId: z.string().min(1).max(191), userAnswer: z.string().max(256) }).strict())
      .min(1)
      .max(500),
  })
  .strict();

export async function POST(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return apiError({ status: 401, code: "UNAUTHENTICATED", message: "Sign in required", log: { route: ROUTE } });
  }

  const rateLimited = await enforcePlaylistWriteRateLimit(request, session.user.id, "create-category-attempt");
  if (rateLimited) return rateLimited;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return apiError({ status: 400, code: "INVALID_BODY", message: "Invalid JSON body", log: { route: ROUTE } });
  }

  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    return apiError({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Invalid attempt payload",
      details: zodErrorDetails(parsed.error),
      log: { route: ROUTE, userId: session.user.id },
    });
  }

  const verified = verifyCategorySessionToken(parsed.data.token);
  if (!verified.valid) {
    return apiError({ status: 401, code: "UNAUTHORIZED", message: "Invalid quiz session", details: { reason: verified.reason }, log: { route: ROUTE, userId: session.user.id } });
  }
  if (verified.payload.uid !== session.user.id) {
    return apiError({ status: 401, code: "UNAUTHORIZED", message: "Quiz session does not match user", log: { route: ROUTE, userId: session.user.id } });
  }

  const expectedIds = new Set(verified.payload.trackIds);
  const submittedIds = new Set<string>();
  for (const answer of parsed.data.answers) {
    if (submittedIds.has(answer.trackId)) {
      return apiError({ status: 400, code: "VALIDATION_ERROR", message: "Duplicate track answers are not allowed", log: { route: ROUTE, userId: session.user.id } });
    }
    submittedIds.add(answer.trackId);
    if (!expectedIds.has(answer.trackId)) {
      return apiError({ status: 400, code: "VALIDATION_ERROR", message: "Answers contain an unknown track id", log: { route: ROUTE, userId: session.user.id } });
    }
  }
  if (submittedIds.size !== expectedIds.size) {
    return apiError({ status: 400, code: "VALIDATION_ERROR", message: "Answers must include every track exactly once", log: { route: ROUTE, userId: session.user.id } });
  }

  try {
    const tracks = await db.catalogTrack.findMany({
      where: { id: { in: verified.payload.trackIds } },
      select: { id: true, title: true },
    });
    const titleById = new Map(tracks.map((track) => [track.id, track.title]));

    let score = 0;
    for (const answer of parsed.data.answers) {
      const title = titleById.get(answer.trackId);
      if (title && isQuizAnswerCorrect(answer.userAnswer, title)) score += 1;
    }

    const filter = verified.payload.filter;
    const attempt = await db.categoryAttempt.create({
      data: {
        userId: session.user.id,
        filterKey: buildFilterKey(filter),
        category: filter.category ?? null,
        genre: filter.genre ?? null,
        country: filter.country ?? null,
        yearFrom: filter.yearFrom ?? null,
        yearTo: filter.yearTo ?? null,
        score,
        totalQuestions: verified.payload.trackIds.length,
        difficulty: verified.payload.diff,
        answerMode: verified.payload.mode,
      },
    });

    return NextResponse.json({ attempt }, { status: 201 });
  } catch (error) {
    return apiError({ status: 500, code: "INTERNAL_SERVER_ERROR", message: "Failed to save attempt", log: { route: ROUTE, userId: session.user.id, cause: error } });
  }
}

const getQuerySchema = z
  .object({
    difficulty: z.enum(QUIZ_DIFFICULTY_VALUES),
    answerMode: z.enum(QUIZ_ANSWER_MODE_VALUES),
    totalQuestions: z.number().int().positive(),
  })
  .strict();

export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return apiError({ status: 401, code: "UNAUTHENTICATED", message: "Sign in required", log: { route: ROUTE } });
  }

  const url = new URL(request.url);
  const filterParsed = categoryFilterSchema.safeParse(rawFilterFromSearchParams(url.searchParams));
  const metaParsed = getQuerySchema.safeParse({
    difficulty: url.searchParams.get("difficulty"),
    answerMode: url.searchParams.get("answerMode"),
    totalQuestions: Number(url.searchParams.get("totalQuestions")),
  });
  if (!filterParsed.success) {
    return apiError({ status: 400, code: "VALIDATION_ERROR", message: "Invalid leaderboard filter", details: zodErrorDetails(filterParsed.error), log: { route: ROUTE, userId: session.user.id } });
  }
  if (!metaParsed.success) {
    return apiError({ status: 400, code: "VALIDATION_ERROR", message: "Invalid leaderboard query", details: zodErrorDetails(metaParsed.error), log: { route: ROUTE, userId: session.user.id } });
  }

  const filterKey = buildFilterKey(filterParsed.data);
  const where = {
    filterKey,
    difficulty: metaParsed.data.difficulty,
    answerMode: metaParsed.data.answerMode,
    totalQuestions: metaParsed.data.totalQuestions,
  };

  try {
    const attempts = await db.categoryAttempt.findMany({
      where,
      include: { user: { select: { name: true, email: true } } },
      orderBy: [{ score: "desc" }, { createdAt: "asc" }],
    });

    const leaderboard: Array<{ userId: string; userName: string; score: number; totalQuestions: number; difficulty: string; answerMode: string; createdAt: Date }> = [];
    const seen = new Set<string>();
    for (const attempt of attempts) {
      if (seen.has(attempt.userId)) continue;
      seen.add(attempt.userId);
      leaderboard.push({
        userId: attempt.userId,
        userName: getUserDisplayName(attempt.user.name, attempt.user.email),
        score: attempt.score,
        totalQuestions: attempt.totalQuestions,
        difficulty: attempt.difficulty,
        answerMode: attempt.answerMode,
        createdAt: attempt.createdAt,
      });
      if (leaderboard.length >= 10) break;
    }

    const userHistory = await db.categoryAttempt.findMany({
      where: { ...where, userId: session.user.id },
      orderBy: { createdAt: "desc" },
      take: 10,
    });

    return NextResponse.json({ leaderboard, userHistory });
  } catch (error) {
    return apiError({ status: 500, code: "INTERNAL_SERVER_ERROR", message: "Failed to load leaderboard", log: { route: ROUTE, userId: session.user.id, cause: error } });
  }
}
