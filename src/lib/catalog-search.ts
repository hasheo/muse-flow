// src/lib/catalog-search.ts
export type YearRange = { from: number; to: number };

export type SearchInput = {
  country: string;
  range: YearRange;
  genre?: string;
  extraQueries?: string[];
};

export type EnrichedInfo = {
  year: number | null;
  country: string | null;
  genre: string | null;
  category: string | null;
};

export type CandidateStatus = "ok" | "low-confidence";

/** Candidate written to the preview file (duplicates are excluded before this). */
export type Candidate = {
  youtubeVideoId: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
  year: number | null;
  country: string | null;
  genre: string | null;
  category: string | null;
  musicbrainzId: string | null;
  status: CandidateStatus;
  enrichedCountry: string | null;
  enrichedYear: number | null;
};

export function parseYearRange(value: string): YearRange {
  const match = value.match(/^(\d{4})-(\d{4})$/);
  if (!match) {
    throw new Error(`Invalid year range "${value}" (expected e.g. 2000-2010)`);
  }
  const from = Number(match[1]);
  const to = Number(match[2]);
  if (from > to) {
    throw new Error(`Invalid year range: from (${from}) is after to (${to})`);
  }
  return { from, to };
}

export function buildSearchQueries(input: SearchInput): string[] {
  const { country, range, genre, extraQueries = [] } = input;
  const queries = [
    `${country} songs ${range.from}-${range.to}`,
    `best ${country} songs ${Math.floor(range.from / 10) * 10}s`,
  ];
  if (genre) queries.push(`${country} ${genre} hits`);
  queries.push(...extraQueries);
  return [...new Set(queries.map((q) => q.trim()).filter(Boolean))];
}

export function classifyCandidate(enriched: EnrichedInfo, range: YearRange): CandidateStatus {
  if (enriched.year === null) return "low-confidence";
  if (enriched.year < range.from || enriched.year > range.to) return "low-confidence";
  if (!enriched.category) return "low-confidence";
  return "ok";
}

export function dedupeByVideoId<T extends { youtubeVideoId: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.youtubeVideoId)) continue;
    seen.add(item.youtubeVideoId);
    out.push(item);
  }
  return out;
}
