// src/lib/catalog-localization.ts
import type { YearRange } from "./catalog-search";

type CountryLocalization = {
  /** Per-year song-search phrases. Placeholders: {country} {year}. */
  songTemplates: string[];
  /** Decade-level playlist-search phrases. Placeholders: {country} {decade}. */
  playlistTemplates: string[];
};

// Extensible: add more countries over time.
const LOCALIZATION: Record<string, CountryLocalization> = {
  indonesia: {
    songTemplates: ["lagu {country} {year}", "lagu pop {country} {year}"],
    playlistTemplates: [
      "lagu {country} {decade}an",
      "lagu pop {country} {decade}an",
      "tembang kenangan {decade}an",
      "lagu {country} terpopuler {decade}an",
    ],
  },
};

function fill(template: string, vars: { country: string; year?: number; decade?: number }): string {
  return template
    .replace(/\{country\}/g, vars.country)
    .replace(/\{year\}/g, vars.year !== undefined ? String(vars.year) : "")
    .replace(/\{decade\}/g, vars.decade !== undefined ? String(vars.decade) : "")
    .replace(/\s+/g, " ")
    .trim();
}

export function localizedSongQueries(country: string, range: YearRange): string[] {
  const loc = LOCALIZATION[country.trim().toLowerCase()];
  if (!loc) return [];
  const out: string[] = [];
  const perYear = range.to - range.from <= 12;
  for (const tpl of loc.songTemplates) {
    if (tpl.includes("{year}")) {
      if (perYear) for (let y = range.from; y <= range.to; y++) out.push(fill(tpl, { country, year: y }));
    } else {
      out.push(fill(tpl, { country }));
    }
  }
  return [...new Set(out.filter(Boolean))];
}

export function localizedPlaylistQueries(country: string, range: YearRange): string[] {
  const loc = LOCALIZATION[country.trim().toLowerCase()];
  if (!loc) return [];
  const out: string[] = [];
  for (let decade = Math.floor(range.from / 10) * 10; decade <= range.to; decade += 10) {
    for (const tpl of loc.playlistTemplates) out.push(fill(tpl, { country, decade }));
  }
  return [...new Set(out.filter(Boolean))];
}
