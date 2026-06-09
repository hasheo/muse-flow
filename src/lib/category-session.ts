// src/lib/category-session.ts
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import type { QuizAnswerMode } from "@/lib/quiz-answer-mode";
import type { QuizDifficulty } from "@/lib/quiz-difficulty";
import type { CategoryFilter } from "@/lib/category-filter";

const DEFAULT_TTL_SECONDS = 60 * 30;

const filterSchema = z
  .object({
    category: z.string().optional(),
    genre: z.string().optional(),
    country: z.string().optional(),
    yearFrom: z.number().int().optional(),
    yearTo: z.number().int().optional(),
  })
  .strict();

const categoryPayloadSchema = z
  .object({
    uid: z.string().min(1),
    trackIds: z.array(z.string().min(1)).min(1),
    filter: filterSchema,
    diff: z.string().min(1),
    mode: z.string().min(1),
    iat: z.number().int().nonnegative(),
    exp: z.number().int().nonnegative(),
    nonce: z.string().min(1),
  })
  .strict();

export type CategorySessionPayload = z.infer<typeof categoryPayloadSchema>;

function toBase64Url(value: string) {
  return Buffer.from(value, "utf8").toString("base64url");
}

function fromBase64Url(value: string) {
  return Buffer.from(value, "base64url").toString("utf8");
}

function getSecret() {
  const secret = process.env.QUIZ_SESSION_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) {
    throw new Error("Missing QUIZ_SESSION_SECRET or NEXTAUTH_SECRET.");
  }
  return secret;
}

function sign(data: string, secret: string) {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

export function createCategorySessionToken(input: {
  userId: string;
  trackIds: string[];
  filter: CategoryFilter;
  difficulty: QuizDifficulty;
  answerMode: QuizAnswerMode;
  ttlSeconds?: number;
}) {
  const ttlSeconds = input.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const payload: CategorySessionPayload = {
    uid: input.userId,
    trackIds: input.trackIds,
    filter: input.filter,
    diff: input.difficulty,
    mode: input.answerMode,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
    nonce: randomUUID(),
  };

  const header = { alg: "HS256", typ: "CST" } as const;
  const encodedHeader = toBase64Url(JSON.stringify(header));
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = sign(signingInput, getSecret());
  return `${signingInput}.${signature}`;
}

export function verifyCategorySessionToken(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false as const, reason: "Malformed token" };
  }

  const [encodedHeader, encodedPayload, signature] = parts;
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSignature = sign(signingInput, getSecret());

  const actualBuffer = Buffer.from(signature, "utf8");
  const expectedBuffer = Buffer.from(expectedSignature, "utf8");
  if (actualBuffer.length !== expectedBuffer.length) {
    return { valid: false as const, reason: "Invalid signature" };
  }
  if (!timingSafeEqual(actualBuffer, expectedBuffer)) {
    return { valid: false as const, reason: "Invalid signature" };
  }

  let payloadRaw: unknown;
  try {
    payloadRaw = JSON.parse(fromBase64Url(encodedPayload));
  } catch {
    return { valid: false as const, reason: "Invalid payload" };
  }

  const parsed = categoryPayloadSchema.safeParse(payloadRaw);
  if (!parsed.success) {
    return { valid: false as const, reason: "Invalid payload shape" };
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (parsed.data.exp < nowSeconds) {
    return { valid: false as const, reason: "Token expired" };
  }

  return { valid: true as const, payload: parsed.data };
}
