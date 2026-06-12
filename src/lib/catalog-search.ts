// src/lib/catalog-search.ts
import { localizedPlaylistQueries, localizedSongQueries } from "./catalog-localization";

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

/** Ranges up to this many years wide get per-year queries; wider ranges fall back to per-decade. */
const PER_YEAR_MAX_SPAN = 12;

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
  const decade = Math.floor(range.from / 10) * 10;
  const queries = [`${country} songs ${range.from}-${range.to}`];
  if (range.to - range.from <= PER_YEAR_MAX_SPAN) {
    queries.push(`best ${country} songs ${decade}s`);
    for (let y = range.from; y <= range.to; y++) queries.push(`${country} songs ${y}`);
  } else {
    for (let d = decade; d <= range.to; d += 10) queries.push(`best ${country} songs ${d}s`);
  }
  if (genre) queries.push(`${country} ${genre} hits`);
  queries.push(...localizedSongQueries(country, range));
  queries.push(...extraQueries);
  return [...new Set(queries.map((q) => q.trim()).filter(Boolean))];
}

export function buildPlaylistSearchQueries(input: SearchInput): string[] {
  const { country, range, genre, extraQueries = [] } = input;
  const queries: string[] = [];
  for (let d = Math.floor(range.from / 10) * 10; d <= range.to; d += 10) {
    queries.push(`best ${country} songs ${d}s`);
    queries.push(`${country} songs ${d}s playlist`);
    if (genre) queries.push(`${country} ${genre} ${d}s`);
  }
  queries.push(...localizedPlaylistQueries(country, range));
  queries.push(...extraQueries);
  return [...new Set(queries.map((q) => q.trim()).filter(Boolean))];
}

// Codes that mean "no/worldwide country" — treated as indeterminate, never a mismatch.
const INDETERMINATE_COUNTRY = new Set(["xw", "zz", "xx", "worldwide", "[worldwide]", "unknown"]);

/**
 * Normalize a country value (ISO-2 code OR an English name) to a comparable
 * lowercase English name. Returns null for empty/worldwide/unknown values.
 */
function normalizeCountry(value: string | null | undefined): string | null {
  if (!value) return null;
  const lower = value.trim().toLowerCase();
  if (!lower || INDETERMINATE_COUNTRY.has(lower)) return null;
  if (/^[a-z]{2}$/.test(lower)) {
    try {
      const name = new Intl.DisplayNames(["en"], { type: "region" }).of(lower.toUpperCase());
      if (name && name.toUpperCase() !== lower.toUpperCase()) return name.toLowerCase();
    } catch {
      // Not a resolvable region code — fall through to the raw code.
    }
    return lower;
  }
  return lower;
}

/**
 * Does an enriched country match the requested one? Lenient by design: an
 * absent/worldwide enriched country is treated as a match (don't penalize what
 * we can't verify); a known-but-different country is a mismatch. Substring
 * comparison handles multi-word names (e.g. "Korea" ↔ "South Korea").
 */
export function countryMatches(requested: string, enriched: string | null | undefined): boolean {
  const e = normalizeCountry(enriched);
  if (e === null) return true;
  const r = normalizeCountry(requested);
  if (r === null) return true;
  return e === r || e.includes(r) || r.includes(e);
}

export function classifyCandidate(
  enriched: EnrichedInfo,
  range: YearRange,
  requestedCountry: string,
): CandidateStatus {
  if (enriched.year === null) return "low-confidence";
  if (enriched.year < range.from || enriched.year > range.to) return "low-confidence";
  if (!enriched.category) return "low-confidence";
  if (!countryMatches(requestedCountry, enriched.country)) return "low-confidence";
  return "ok";
}

export function classifyForPlaylist(enriched: EnrichedInfo): CandidateStatus {
  return enriched.category ? "ok" : "low-confidence";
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

function normalizeTitleArtistKey(title: string, artist: string): string {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  return `${norm(title)}|${norm(artist)}`;
}

/** Collapse the same song across different uploads (same title + artist, ignoring case/punctuation). */
export function dedupeByTitleArtist<T extends { title: string; artist: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = normalizeTitleArtistKey(item.title, item.artist);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
