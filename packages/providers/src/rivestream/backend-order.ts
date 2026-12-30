/**
 * Last-resort list for when service discovery is unreachable.
 *
 * Captured from `GET /api/providers` on 2026-12-22, fastest live responders
 * first. Retired names cost a request each: `riven` led the old list and hung
 * the whole resolve. `horizon` (6s timeout) and `faye` (bumper only) are omitted.
 *
 * Exported for the prune regression test — a re-added dead name must fail
 * loudly here, not as wasted live attempts.
 */
export const RIVESTREAM_STATIC_PROVIDER_SERVICES = [
  "citadel",
  "cinevo",
  "lumen",
  "cynis",
  "primetime",
  "kaizo",
  "asiacloud",
  "phantom",
  "ridge",
  "riona",
  "auris",
  "bellatrix",
  "meteora",
  "pulse",
  "primevids",
  "vaultis",
  "astron",
  "ionis",
  "rune",
] as const;

/**
 * Backends observed dead live: `savannah`, `prometheus`, `quasar`, and
 * `solstice` return no sources for titles other mirrors serve. `primevids`
 * answered 403 on 2026-10-14 and returned sources again on 2026-11-12, so it
 * is no longer demoted. Demoted names stay in the walk as a last resort —
 * upstream rotates backends, so a demoted name may recover — but sorted behind
 * every healthy mirror so the sequential cycle reaches a working lane (e.g.
 * citadel) before spending a single attempt on them. Matching is
 * case-insensitive; discovery casing is upstream-controlled.
 */
export const RIVESTREAM_DEMOTED_BACKENDS: ReadonlySet<string> = new Set(
  ["savannah", "prometheus", "quasar", "solstice", "fortress", "kismet"].map((name) =>
    name.toLowerCase(),
  ),
);

export function isRivestreamDemotedBackend(provider: string): boolean {
  return RIVESTREAM_DEMOTED_BACKENDS.has(provider.toLowerCase());
}

/**
 * `nomis` serves Nomorflix, which answers apps with a notice asking viewers to
 * register there. It is left out even when discovery lists it.
 */
const RIVESTREAM_LEFT_OUT_BACKENDS: ReadonlySet<string> = new Set(["nomis"]);

function withoutLeftOutBackends(providers: readonly string[]): readonly string[] {
  return providers.filter((provider) => !RIVESTREAM_LEFT_OUT_BACKENDS.has(provider.toLowerCase()));
}

/**
 * Stable partition of a service list: healthy mirrors keep discovery order up
 * front, demoted backends trail in discovery order. Only left-out backends are dropped — a
 * demoted backend that recovers still resolves when everything ahead of it
 * fails, and an explicitly pinned source still outranks the order via the
 * candidate priority in `buildRivestreamCycleCandidates`.
 */
export function demoteRivestreamDeadBackends(discovered: readonly string[]): readonly string[] {
  const providers = withoutLeftOutBackends(discovered);
  const healthy = providers.filter((provider) => !isRivestreamDemotedBackend(provider));
  if (healthy.length === providers.length) return [...providers];
  const demoted = providers.filter((provider) => isRivestreamDemotedBackend(provider));
  return [...healthy, ...demoted];
}

const RIVESTREAM_FAST_LIVE_BACKENDS = ["citadel", "cinevo", "lumen", "cynis", "primetime"] as const;

/**
 * When live discovery puts slow `kaizo` ahead of proven-fast `citadel`,
 * promote the fast backends ahead of `kaizo` so a `kaizo` miss or 3.5s
 * scraper timeout does not abort the walk before fast mirrors are tried.
 */
export function promoteFastRivestreamBackends(providers: readonly string[]): readonly string[] {
  const kaizoIndex = providers.findIndex((p) => p.toLowerCase() === "kaizo");
  if (kaizoIndex < 0) return providers;
  const promoted: string[] = [];
  const promotedSet = new Set<string>();
  for (const fast of RIVESTREAM_FAST_LIVE_BACKENDS) {
    const match = providers.find((p) => p.toLowerCase() === fast);
    if (match) {
      promoted.push(match);
      promotedSet.add(match.toLowerCase());
    }
  }
  if (promoted.length === 0) return providers;
  const before = providers.slice(0, kaizoIndex).filter((p) => !promotedSet.has(p.toLowerCase()));
  const fromKaizo = providers.slice(kaizoIndex).filter((p) => !promotedSet.has(p.toLowerCase()));
  return [...before, ...promoted, ...fromKaizo];
}
