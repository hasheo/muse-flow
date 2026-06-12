// src/lib/__tests__/category-session.test.ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createCategorySessionToken, verifyCategorySessionToken } from "@/lib/category-session";

const ORIGINAL_SECRET = process.env.QUIZ_SESSION_SECRET;
const ORIGINAL_NEXTAUTH = process.env.NEXTAUTH_SECRET;

beforeEach(() => {
  process.env.QUIZ_SESSION_SECRET = "test-secret-for-category-session-tests-12345678";
});

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.QUIZ_SESSION_SECRET;
  else process.env.QUIZ_SESSION_SECRET = ORIGINAL_SECRET;
  if (ORIGINAL_NEXTAUTH === undefined) delete process.env.NEXTAUTH_SECRET;
  else process.env.NEXTAUTH_SECRET = ORIGINAL_NEXTAUTH;
});

function baseInput(overrides: Partial<Parameters<typeof createCategorySessionToken>[0]> = {}) {
  return {
    userId: "user-1",
    trackIds: ["track-1", "track-2", "track-3"],
    filter: { category: "J-Pop" as string | undefined },
    difficulty: "normal" as const,
    answerMode: "typed" as const,
    ...overrides,
  };
}

describe("category-session", () => {
  it("round-trips its payload", () => {
    const token = createCategorySessionToken(baseInput());
    const result = verifyCategorySessionToken(token);
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.payload.uid).toBe("user-1");
    expect(result.payload.trackIds).toEqual(["track-1", "track-2", "track-3"]);
    expect(result.payload.filter).toEqual({ category: "J-Pop" });
    expect(result.payload.diff).toBe("normal");
    expect(result.payload.mode).toBe("typed");
  });

  it("round-trips a filter with yearFrom and yearTo", () => {
    const token = createCategorySessionToken(
      baseInput({ filter: { category: "J-Pop", yearFrom: 1990, yearTo: 1999 } }),
    );
    const result = verifyCategorySessionToken(token);
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.payload.filter).toEqual({ category: "J-Pop", yearFrom: 1990, yearTo: 1999 });
  });

  it("rejects a tampered payload", () => {
    const token = createCategorySessionToken(baseInput());
    const [header, payload, signature] = token.split(".");
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    decoded.trackIds = ["hacked"];
    const tampered = `${header}.${Buffer.from(JSON.stringify(decoded), "utf8").toString("base64url")}.${signature}`;
    expect(verifyCategorySessionToken(tampered).valid).toBe(false);
  });

  it("rejects a token signed with a different secret", () => {
    const token = createCategorySessionToken(baseInput());
    process.env.QUIZ_SESSION_SECRET = "a-different-secret-entirely-32chars-long";
    expect(verifyCategorySessionToken(token).valid).toBe(false);
  });

  it("rejects a malformed token", () => {
    expect(verifyCategorySessionToken("not-a-token").valid).toBe(false);
    expect(verifyCategorySessionToken("only.two").valid).toBe(false);
  });

  it("rejects expired tokens", () => {
    const token = createCategorySessionToken(baseInput({ ttlSeconds: -10 }));
    const result = verifyCategorySessionToken(token);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.reason).toBe("Token expired");
  });

  it("falls back to NEXTAUTH_SECRET when QUIZ_SESSION_SECRET is missing", () => {
    delete process.env.QUIZ_SESSION_SECRET;
    process.env.NEXTAUTH_SECRET = "fallback-secret-of-sufficient-length-abcdef";
    const token = createCategorySessionToken(baseInput());
    expect(verifyCategorySessionToken(token).valid).toBe(true);
  });
});
