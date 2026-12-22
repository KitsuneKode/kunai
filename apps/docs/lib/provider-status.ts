import generated from "./generated-provider-status.json";

export type ProviderSweepStatus = "healthy" | "degraded" | "blocked" | "down" | "dead";

/** What the status board shows. The raw sweep status stays on the row as detail. */
export type ProviderDisplayStatus = "working" | "limited" | "down";

export function displayStatus(status: ProviderSweepStatus): ProviderDisplayStatus {
  if (status === "healthy") return "working";
  if (status === "degraded" || status === "blocked") return "limited";
  return "down";
}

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
  "https://github.com/KitsuneKode/kunai/releases/download/provider-status/provider-status.json";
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
