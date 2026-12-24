import { codeMetadata, type ProviderMetadata } from "./code-metadata";
import generated from "./generated-provider-status.json";

export type ProviderSweepStatus = "healthy" | "degraded" | "blocked" | "down" | "dead";

export type ProviderStatusRow = {
  readonly id: string;
  readonly upstreamHttp: number | null;
  readonly upstreamReachable: boolean;
  readonly resolveStatus: string;
  readonly resolveMs: number | null;
  readonly qualifiedForDefaultPlayback: boolean;
  readonly failureCode: string | null;
  readonly streams: number;
  readonly qualities: readonly string[];
  readonly servers: readonly string[];
  readonly audioLanguages: readonly string[];
  readonly subtitleLanes: number;
  readonly effectiveStatus: ProviderSweepStatus;
  readonly note: string;
};

export type ProviderStatusFile = {
  readonly generatedAt: string;
  readonly schemaVersion: 1;
  readonly defaultAttemptBudgetMs: number;
  readonly providers: readonly ProviderStatusRow[];
};

const PUBLISHED_URL =
  "https://raw.githubusercontent.com/KitsuneKode/kunai/published/provider-status.json";
const ONE_HOUR_S = 3_600;

// SAFETY: written by provider-status-sweep.ts with exactly this schema; the
// sweep is the single producer.
const bundled = generated as ProviderStatusFile;

/** The daily sweep's latest result; the copy from build time when it cannot be read. */
export async function loadProviderStatus(
  fetchStatus: typeof fetch = fetch,
): Promise<ProviderStatusFile> {
  try {
    const response = await fetchStatus(PUBLISHED_URL, {
      next: { revalidate: ONE_HOUR_S },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return bundled;
    // SAFETY: same producer as above, and publish-provider-status.sh checks the shape.
    const published = (await response.json()) as ProviderStatusFile;
    return published.schemaVersion === 1 && published.generatedAt > bundled.generatedAt
      ? published
      : bundled;
  } catch {
    return bundled;
  }
}

/** lit: it played. low: it answered, but not well or not to us. out: no answer. */
export type LanternLight = "lit" | "low" | "out";

export type SourceLantern = {
  readonly id: string;
  readonly name: string;
  readonly light: LanternLight;
  readonly said: string;
  readonly seconds: number | null;
  readonly about: string;
  /** What it had for the title we asked for, each a few words. */
  readonly has: readonly string[];
  readonly why: string | null;
};

const SAID = {
  healthy: { light: "lit", said: "works", why: null },
  degraded: {
    light: "low",
    said: "unsteady",
    why: "It answered, but was slow or had nothing to play this time.",
  },
  blocked: {
    light: "low",
    said: "refused us",
    why: "It turns away servers like the one that runs this check. It may still work from your home.",
  },
  down: { light: "out", said: "down", why: "The site says it is closed for repairs." },
  dead: { light: "out", said: "no answer", why: "It did not answer." },
} satisfies Record<
  ProviderSweepStatus,
  { readonly light: LanternLight; readonly said: string; readonly why: string | null }
>;

const languageName = new Intl.DisplayNames("en", { type: "language", fallback: "none" });

function languages(codes: readonly string[]): string | null {
  const names = new Set<string>();
  for (const code of codes) {
    try {
      const name = languageName.of(code);
      if (name) names.add(name);
    } catch {
      // Not a language code, so there is nothing to call it.
    }
  }
  return names.size > 0 ? `Audio in ${new Intl.ListFormat("en").format([...names])}` : null;
}

function whatItHas(row: ProviderStatusRow): readonly string[] {
  const tallest = Math.max(0, ...row.qualities.map((quality) => Number.parseInt(quality, 10) || 0));
  return [
    tallest > 0 ? `Up to ${tallest}p` : null,
    languages(row.audioLanguages),
    row.subtitleLanes > 0
      ? `${row.subtitleLanes} subtitle ${row.subtitleLanes === 1 ? "track" : "tracks"}`
      : null,
  ].filter((fact) => fact !== null);
}

const BRIGHTNESS = { lit: 0, low: 1, out: 2 } satisfies Record<LanternLight, number>;

function toLantern(source: ProviderMetadata, row: ProviderStatusRow): SourceLantern {
  const { light, said, why } = SAID[row.effectiveStatus];
  return {
    id: source.id,
    name: source.displayName,
    light,
    said,
    seconds: light === "lit" && row.resolveMs ? row.resolveMs / 1_000 : null,
    about: source.description,
    has: light === "lit" ? whatItHas(row) : [],
    why,
  };
}

/** The daily check as two lines of lanterns, quickest first. Retired sources are left out. */
export function sourceLanterns(
  status: ProviderStatusFile,
  sources: readonly ProviderMetadata[] = codeMetadata.providers,
) {
  const rows = new Map(status.providers.map((row) => [row.id, row]));
  const hang = (wanted: (source: ProviderMetadata) => boolean) =>
    sources
      .filter(wanted)
      .flatMap((source) => {
        const row = rows.get(source.id);
        return row ? [toLantern(source, row)] : [];
      })
      .toSorted(
        (a, b) => BRIGHTNESS[a.light] - BRIGHTNESS[b.light] || (a.seconds ?? 0) - (b.seconds ?? 0),
      );
  const isAnime = (source: ProviderMetadata) => source.mediaKinds.includes("anime");
  return [
    { name: "Films, series and YouTube", lanterns: hang((source) => !isAnime(source)) },
    { name: "Anime", lanterns: hang(isAnime) },
  ].filter(({ lanterns }) => lanterns.length > 0);
}
