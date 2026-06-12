// src/lib/category-filter.ts
import { z } from "zod";
import type { Prisma } from "@prisma/client";

export const MIN_TRACKS_TO_START = 5;
export const MIN_QUESTIONS = 5;
export const DEFAULT_QUESTIONS = 10;

export const categoryFilterSchema = z
  .object({
    category: z.string().trim().min(1).max(100).optional(),
    genre: z.string().trim().min(1).max(100).optional(),
    country: z.string().trim().min(1).max(100).optional(),
    yearFrom: z.number().int().min(1000).max(9999).optional(),
    yearTo: z.number().int().min(1000).max(9999).optional(),
  })
  .strict()
  .refine((f) => f.yearFrom == null || f.yearTo == null || f.yearFrom <= f.yearTo, {
    message: "yearFrom must be less than or equal to yearTo",
    path: ["yearFrom"],
  });

export type CategoryFilter = z.infer<typeof categoryFilterSchema>;

export function buildFilterKey(filter: CategoryFilter): string {
  const parts: string[] = [];
  if (filter.category) parts.push(`cat:${filter.category.trim().toLowerCase()}`);
  if (filter.genre) parts.push(`gen:${filter.genre.trim().toLowerCase()}`);
  if (filter.country) parts.push(`cou:${filter.country.trim().toLowerCase()}`);
  if (filter.yearFrom != null || filter.yearTo != null) {
    parts.push(`yr:${filter.yearFrom ?? ""}-${filter.yearTo ?? ""}`);
  }
  parts.sort();
  return parts.join("&");
}

export function buildCatalogWhere(filter: CategoryFilter): Prisma.CatalogTrackWhereInput {
  const where: Prisma.CatalogTrackWhereInput = {};
  if (filter.category) where.category = filter.category;
  if (filter.genre) where.genre = filter.genre;
  if (filter.country) where.country = filter.country;
  if (filter.yearFrom != null || filter.yearTo != null) {
    where.year = {
      ...(filter.yearFrom != null ? { gte: filter.yearFrom } : {}),
      ...(filter.yearTo != null ? { lte: filter.yearTo } : {}),
    };
  }
  return where;
}

/** Build a raw (unvalidated) filter object from URL search params. Routes should
 * pass the result through `categoryFilterSchema.safeParse`. */
export function rawFilterFromSearchParams(sp: URLSearchParams): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  const category = sp.get("category");
  if (category) raw.category = category;
  const genre = sp.get("genre");
  if (genre) raw.genre = genre;
  const country = sp.get("country");
  if (country) raw.country = country;
  const yearFrom = sp.get("yearFrom");
  if (yearFrom) { const n = Number(yearFrom); if (Number.isFinite(n)) raw.yearFrom = n; }
  const yearTo = sp.get("yearTo");
  if (yearTo) { const n = Number(yearTo); if (Number.isFinite(n)) raw.yearTo = n; }
  return raw;
}
