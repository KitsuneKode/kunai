import type { Container } from "@/container";
import { providerMetadataMatchesLane } from "@/domain/provider-lane";
import type { ProviderLane } from "@/domain/types";
import type { ProviderId } from "@kunai/types";

export type ProviderHealthResetScope =
  | "current-provider"
  | "current-title"
  | "current-title-provider"
  | "anime-lane"
  | "series-lane"
  | "all"
  | false;

const RESET_SCOPE_LABELS: Record<Exclude<ProviderHealthResetScope, false>, string> = {
  "current-provider": "the active provider",
  "current-title": "this show",
  "current-title-provider": "this show on the active provider",
  "anime-lane": "all anime providers",
  "series-lane": "all series providers",
  all: "every source and title",
};

export type ProviderHealthResetOption = {
  readonly value: ProviderHealthResetScope;
  readonly label: string;
  readonly detail?: string;
};

function describeResetResult(
  scope: Exclude<ProviderHealthResetScope, false>,
  clearedGlobal: number,
  clearedTitle: number,
  clearedEndpoints: number,
): string {
  const target = RESET_SCOPE_LABELS[scope];
  if (clearedGlobal === 0 && clearedTitle === 0 && clearedEndpoints === 0) {
    return `No failure memory found for ${target}. Playback can retry as-is, or use /recompute.`;
  }
  const parts: string[] = [];
  if (clearedGlobal > 0) {
    parts.push(
      clearedGlobal === 1
        ? "Forgot which sources failed"
        : `Cleared global failure memory for ${clearedGlobal} providers`,
    );
  }
  if (clearedTitle > 0) {
    parts.push("Forgot source failures for titles");
  }
  if (clearedEndpoints > 0) {
    parts.push(
      clearedEndpoints === 1
        ? "Cleared 1 quarantined endpoint"
        : `Cleared ${clearedEndpoints} quarantined endpoints`,
    );
  }
  return `${parts.join(". ")}. Retry playback or /recompute.`;
}

export function buildProviderHealthResetOptions(
  container: Container,
): readonly ProviderHealthResetOption[] {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  const providerName =
    container.providerRegistry.get(state.provider)?.metadata.name ?? state.provider;
  const isAnime = state.mode === "anime";
  const laneOptions = isAnime
    ? [
        {
          value: "anime-lane" as const,
          label: "Forget anime source failures",
          detail: "Try every anime source again",
        },
        {
          value: "series-lane" as const,
          label: "Forget series and film source failures",
          detail: "Global failure memory for series and movie providers",
        },
      ]
    : [
        {
          value: "series-lane" as const,
          label: "Forget series and film source failures",
          detail: "Try every series and film source again",
        },
        {
          value: "anime-lane" as const,
          label: "Forget anime source failures",
          detail: "Global failure memory for anime providers",
        },
      ];

  return [
    {
      value: "current-provider" as const,
      label: `Forget failures for ${providerName}`,
      detail: "Try this source again everywhere",
    },
    ...(title
      ? [
          {
            value: "current-title" as const,
            label: `Forget source failures for ${title.name}`,
            detail: "Try every source again for this title",
          },
          {
            value: "current-title-provider" as const,
            label: `Forget ${providerName} on ${title.name}`,
            detail: "Try this source again for this title",
          },
        ]
      : []),
    ...laneOptions,
    {
      value: "all" as const,
      label: "Forget every source failure",
      detail: "Try every source again for everything",
    },
    { value: false, label: "Cancel" },
  ];
}

export async function applyProviderHealthResetScope(
  container: Container,
  scope: Exclude<ProviderHealthResetScope, false>,
): Promise<{
  readonly clearedGlobal: number;
  readonly clearedTitle: number;
  readonly clearedEndpoints: number;
}> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  let clearedGlobal = 0;
  let clearedTitle = 0;
  let clearedEndpoints = 0;

  const laneProviderIds = (lane: ProviderLane): ProviderId[] =>
    container.providerRegistry
      .getAll()
      .filter((provider) => providerMetadataMatchesLane(provider.metadata, lane))
      .map((provider) => provider.metadata.id);

  switch (scope) {
    case "current-provider":
      clearedGlobal = container.providerHealth.delete(state.provider);
      clearedEndpoints = container.endpointHealth.deleteByProvider(state.provider);
      break;
    case "current-title":
      if (title) {
        container.titleProviderHealth.clear(title.id);
        clearedTitle = 1;
        // Endpoint rows are keyed by provider+endpoint, not by title: only
        // lift rows this title contributed evidence to.
        clearedEndpoints = container.endpointHealth.clearTitle(title.id);
      }
      break;
    case "current-title-provider":
      if (title) {
        container.titleProviderHealth.clear(title.id, state.provider);
        clearedTitle = 1;
        clearedEndpoints = container.endpointHealth.clearTitle(title.id, state.provider);
      }
      break;
    case "anime-lane":
      clearedGlobal = container.providerHealth.deleteMany(laneProviderIds("anime"));
      clearedEndpoints = laneProviderIds("anime").reduce(
        (count, providerId) => count + container.endpointHealth.deleteByProvider(providerId),
        0,
      );
      break;
    case "series-lane":
      clearedGlobal = container.providerHealth.deleteMany(laneProviderIds("series"));
      clearedEndpoints = laneProviderIds("series").reduce(
        (count, providerId) => count + container.endpointHealth.deleteByProvider(providerId),
        0,
      );
      break;
    case "all":
      clearedGlobal = container.providerHealth.clearAll();
      container.titleProviderHealth.clearAll();
      clearedTitle = 1;
      clearedEndpoints = container.endpointHealth.clearAll();
      break;
  }

  container.diagnosticsService.record({
    category: "provider",
    message: "Provider health memory reset",
    context: {
      scope,
      clearedGlobal,
      clearedTitle,
      clearedEndpoints,
      titleId: title?.id ?? null,
      providerId: state.provider,
    },
  });

  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: describeResetResult(scope, clearedGlobal, clearedTitle, clearedEndpoints),
  });

  return { clearedGlobal, clearedTitle, clearedEndpoints };
}
