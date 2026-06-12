// src/app/api/quiz/category/facets/route.ts
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";

import { apiError } from "@/lib/api-response";
import { authOptions } from "@/lib/auth";
import { getCategoryFacets } from "@/lib/category-catalog";

const ROUTE = "quiz-category-facets";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return apiError({ status: 401, code: "UNAUTHENTICATED", message: "Sign in required", log: { route: ROUTE } });
  }

  try {
    const facets = await getCategoryFacets();
    return NextResponse.json(facets);
  } catch (error) {
    return apiError({
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
      message: "Failed to load categories",
      log: { route: ROUTE, userId: session.user.id, cause: error },
    });
  }
}
