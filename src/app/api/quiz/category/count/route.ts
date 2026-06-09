// src/app/api/quiz/category/count/route.ts
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";

import { apiError, zodErrorDetails } from "@/lib/api-response";
import { authOptions } from "@/lib/auth";
import { categoryFilterSchema, rawFilterFromSearchParams } from "@/lib/category-filter";
import { countMatching } from "@/lib/category-catalog";

const ROUTE = "quiz-category-count";

export async function GET(request: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return apiError({ status: 401, code: "UNAUTHENTICATED", message: "Sign in required", log: { route: ROUTE } });
  }

  const url = new URL(request.url);
  const parsed = categoryFilterSchema.safeParse(rawFilterFromSearchParams(url.searchParams));
  if (!parsed.success) {
    return apiError({
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Invalid filter",
      details: zodErrorDetails(parsed.error),
      log: { route: ROUTE, userId: session.user.id },
    });
  }

  try {
    const count = await countMatching(parsed.data);
    return NextResponse.json({ count });
  } catch (error) {
    return apiError({
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
      message: "Failed to count tracks",
      log: { route: ROUTE, userId: session.user.id, cause: error },
    });
  }
}
