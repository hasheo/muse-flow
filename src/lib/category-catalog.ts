// src/lib/category-catalog.ts
import type { Track } from "@/lib/catalog";
import { buildCatalogWhere, type CategoryFilter } from "@/lib/category-filter";
import { db } from "@/lib/db";
import { eligibleWhere } from "@/lib/library";
import { shuffleItems } from "@/lib/quiz-utils";
import type { CategoryFacets } from "@/lib/quiz-types";

export async function countMatching(filter: CategoryFilter): Promise<number> {
  return db.catalogTrack.count({ where: { ...eligibleWhere, ...buildCatalogWhere(filter) } });
}

export async function pickRandomCatalogTracks(filter: CategoryFilter, n: number): Promise<Track[]> {
  if (n <= 0) return [];
  const where = { ...eligibleWhere, ...buildCatalogWhere(filter) };
  const ids = await db.catalogTrack.findMany({ where, select: { id: true } });
  const chosen = shuffleItems(ids.map((row) => row.id)).slice(0, n);
  if (!chosen.length) return [];

  const rows = await db.catalogTrack.findMany({
    where: { id: { in: chosen } },
    select: {
      id: true,
      title: true,
      artist: true,
      album: true,
      duration: true,
      cover: true,
      youtubeVideoId: true,
    },
  });

  const byId = new Map(rows.map((row) => [row.id, row]));
  return chosen
    .map((id) => byId.get(id))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .map((row) => ({
      id: row.id,
      title: row.title,
      artist: row.artist,
      album: row.album,
      duration: row.duration,
      cover: row.cover,
      sourceType: "youtube" as const,
      youtubeVideoId: row.youtubeVideoId,
    }));
}

export async function getCategoryFacets(): Promise<CategoryFacets> {
  const [rawCategories, rawGenres, rawCountries, years] = await Promise.all([
    db.catalogTrack.groupBy({ by: ["category"], where: { category: { not: null } }, _count: { _all: true } }),
    db.catalogTrack.groupBy({ by: ["genre"], where: { genre: { not: null }, category: { not: null } }, _count: { _all: true } }),
    db.catalogTrack.groupBy({ by: ["country"], where: { country: { not: null }, category: { not: null } }, _count: { _all: true } }),
    db.catalogTrack.aggregate({ where: { year: { not: null }, category: { not: null } }, _min: { year: true }, _max: { year: true } }),
  ]);
  const categories = rawCategories as Array<{ category: string | null; _count: { _all: number } }>;
  const genres = rawGenres as Array<{ genre: string | null; _count: { _all: number } }>;
  const countries = rawCountries as Array<{ country: string | null; _count: { _all: number } }>;

  const toValues = <K extends string>(rows: Array<Record<K, string | null> & { _count: { _all: number } }>, key: K) =>
    rows
      .map((row) => ({ value: row[key] as string, count: row._count._all }))
      .filter((entry) => Boolean(entry.value))
      .sort((a, b) => b.count - a.count);

  return {
    categories: toValues(categories, "category"),
    genres: toValues(genres, "genre"),
    countries: toValues(countries, "country"),
    years: { min: years._min.year ?? null, max: years._max.year ?? null },
  };
}
