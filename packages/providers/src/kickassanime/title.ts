import type { TitleIdentity } from "@kunai/types";

import { animeCatalogQueries, matchAnimeCatalogRow } from "../shared/anime-catalog-match";
import type { KaaSearchResult } from "./site";

function parseKaaYear(value: number | string | undefined): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}$/.test(trimmed)) return Number.parseInt(trimmed, 10);
  }
  return undefined;
}

export function buildKaaSearchQueries(title: TitleIdentity): string[] {
  return animeCatalogQueries(title, { plainQuotes: true });
}

export function matchKaaShow(
  rows: readonly KaaSearchResult[],
  title: {
    readonly title: TitleIdentity["title"];
    readonly aliases?: TitleIdentity["aliases"];
    readonly year?: number | string;
  },
): string | null {
  return (
    matchAnimeCatalogRow(
      rows,
      { title: title.title, altNames: title.aliases, year: parseKaaYear(title.year) },
      { pairedNames: true },
    )?.slug ?? null
  );
}
