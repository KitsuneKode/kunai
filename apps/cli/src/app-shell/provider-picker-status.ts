import type { ProviderMetadata } from "@/domain/types";
import {
  formatProviderHealthAge,
  resolveEffectiveProviderHealth,
  type EffectiveProviderHealth,
} from "@/services/playback/provider-health-policy";
import type { ProviderHealth, ProviderId } from "@kunai/types";

import type { ShellStatusTone } from "./types";

/**
 * What the provider picker may say about one provider, and the evidence it is
 * allowed to say it from. Nothing here names a provider: a row reads broken
 * only because a store recorded a failure or its manifest declared a fault.
 */
export type ProviderPickerEvidence = {
  /** Global provider health after TTL healing; undefined when never recorded. */
  readonly health: EffectiveProviderHealth | undefined;
  /** Endpoints of this provider under an observed quarantine right now. */
  readonly quarantinedEndpoints?: number;
  /** Live failure streak on the title the picker was opened for. */
  readonly titleFailure?: {
    readonly consecutiveFailures: number;
    readonly errorClass?: string;
  } | null;
  /** Manifest-declared upstream fault (`CoreProviderManifest.knownIssue`). */
  readonly knownIssue?: { readonly since: string; readonly summary: string };
  readonly isCurrentProvider: boolean;
};

export type ProviderPickerStatus = {
  /** success: healthy · warning: failing · error: down or a known issue · neutral: unchecked. */
  readonly tone: ShellStatusTone;
  /** Trailing row state. Survives truncation, so it carries the verdict in words. */
  readonly badge: string;
  /** One- or two-word form for terminals too narrow for the full badge. */
  readonly compactBadge: string;
  /** Why, when the verdict alone does not say it. Leads the row detail. */
  readonly reason?: string;
  /** The whole story in one line, for the footer of the highlighted row. */
  readonly explanation: string;
  /** How long it usually takes, for one that works. */
  readonly resolveMs?: number;
};

type Clause = string | null | undefined;

export function formatResolveSeconds(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function join(parts: readonly Clause[]): string {
  const said = parts.filter((part): part is string => Boolean(part));
  return said.join(", ");
}

function state(
  tone: ShellStatusTone,
  badge: string,
  compactBadge: string,
  explanation: readonly Clause[],
  reason?: Clause,
): ProviderPickerStatus {
  return {
    tone,
    badge,
    compactBadge,
    reason: reason ?? undefined,
    explanation: explanation
      .filter((said): said is string => Boolean(said))
      .map((said) => said.charAt(0).toUpperCase() + said.slice(1))
      .join(". "),
  };
}

export function resolveProviderPickerStatus(
  evidence: ProviderPickerEvidence,
  now: Date = new Date(),
): ProviderPickerStatus {
  const { health, knownIssue, titleFailure, isCurrentProvider } = evidence;
  const status = health?.effectiveStatus;
  const failures = health?.consecutiveFailures ?? 0;
  const streak = failures > 0 ? `failed ${plural(failures, "time")}` : null;
  const age = formatProviderHealthAge(health?.checkedAt, now);
  const quarantined = evidence.quarantinedEndpoints
    ? `${plural(evidence.quarantinedEndpoints, "server")} resting after failing`
    : null;
  const claim = knownIssue
    ? `known problem since ${knownIssue.since}: ${knownIssue.summary}`
    : null;
  const onTitle = titleFailure
    ? `failed ${plural(titleFailure.consecutiveFailures, "time")} on this title`
    : null;
  const stillSelectable = isCurrentProvider ? "it is in use now" : "you can still try it";

  if (status === "down") {
    // "Skipped" is false for the provider that is playing: it is running.
    const skipped = isCurrentProvider ? null : "skipped until it works again";
    return state(
      "error",
      join(["not working", age]),
      "down",
      [
        `${streak ?? "not working"}, last tried ${age}`,
        isCurrentProvider ? null : "Kunai skips it until it works again",
        quarantined,
        claim,
        stillSelectable,
      ],
      skipped,
    );
  }

  // TTL healing lifts a failure out of fallback's way; it is not a success.
  if (health && !health.healedByTtl && status !== "unknown") {
    const degraded = status === "degraded";
    if (degraded || streak) {
      return state(
        "warning",
        join([degraded ? "unreliable" : "failing", age]),
        degraded ? "unreliable" : "failing",
        [
          degraded
            ? `${streak ?? "fails more often than it works"}, last tried ${age}`
            : `the last try failed ${age}`,
          "Kunai still tries it when others fail",
          quarantined,
          claim,
        ],
        quarantined,
      );
    }
    if (titleFailure) {
      const errorClass = titleFailure.errorClass;
      return state(
        "warning",
        "failing on this title",
        "failing",
        [
          `${onTitle}${errorClass ? ` (${errorClass})` : ""}`,
          `other titles worked ${age}`,
          quarantined,
        ],
        errorClass ? `${errorClass} on this title` : "failed on this title",
      );
    }
    if (!health.streakAgedOut) {
      const ms = health.stored?.medianResolveMs;
      const speed =
        ms && Number.isFinite(ms) && ms > 0 ? `usually ready in ${formatResolveSeconds(ms)}` : null;
      return {
        ...state(
          "success",
          `worked ${age}`,
          "works",
          [`last worked ${age}`, speed, quarantined],
          join([quarantined, speed]) || null,
        ),
        resolveMs: speed ? ms : undefined,
      };
    }
    // An aged-out streak falls through to the aged evidence copy below: the
    // last recorded outcome was a failure, so "last worked" would
    // be a lie — but the stain is too old to keep warning about either.
  }

  // From here on there is no local evidence that the provider works. A corrupt
  // timestamp is not evidence of a failure at any particular time either.
  const agedOut =
    (health?.healedByTtl || health?.streakAgedOut) && age !== "unknown age"
      ? `the last try failed ${age}`
      : null;

  if (knownIssue) {
    return state(
      "error",
      "known problem",
      "problem",
      [claim, onTitle ?? agedOut ?? "not tried on this computer", quarantined, stillSelectable],
      knownIssue.summary,
    );
  }
  if (onTitle || quarantined) {
    return state(
      "warning",
      onTitle ? "failing on this title" : (quarantined ?? ""),
      onTitle ? "failing" : "resting",
      [onTitle, quarantined, agedOut ?? "has not worked here yet"],
      onTitle ? quarantined : null,
    );
  }
  return state(
    "neutral",
    agedOut ? `failed ${age}` : "not tried yet",
    "not tried",
    agedOut
      ? [agedOut, "that is long enough ago to try again"]
      : ["you have not used this one yet"],
  );
}

/** The stores a picker row is read from; each is optional so a caller without one says less. */
export type ProviderPickerSources = {
  readonly getProviderHealth?: (providerId: ProviderId) => ProviderHealth | undefined;
  readonly getQuarantinedEndpoints?: (providerId: ProviderId) => number;
  readonly getTitleFailure?: (providerId: ProviderId) => ProviderPickerEvidence["titleFailure"];
};

export function providerPickerStatusFor(
  provider: Pick<ProviderMetadata, "id" | "knownIssue">,
  isCurrentProvider: boolean,
  sources: ProviderPickerSources,
  now?: Date,
): ProviderPickerStatus {
  return resolveProviderPickerStatus(
    {
      health: resolveEffectiveProviderHealth(sources.getProviderHealth?.(provider.id), now),
      quarantinedEndpoints: sources.getQuarantinedEndpoints?.(provider.id),
      titleFailure: sources.getTitleFailure?.(provider.id),
      knownIssue: provider.knownIssue,
      isCurrentProvider,
    },
    now,
  );
}
