import type { Container } from "@/container";
import {
  getModeSwitchTarget,
  type ModeSwitchDirection,
  sessionTargetForMode,
} from "@/domain/session/mode-target";
import {
  ensureSessionProviderMatchesLane,
  resolveProviderIdForSessionLane,
  type SessionProviderLaneLookup,
} from "@/domain/session/session-display";
import type { SessionStateManager } from "@/domain/session/SessionStateManager";
import type { ShellMode } from "@/domain/types";

export {
  getModeSwitchTarget,
  type ModeSwitchDirection,
  sessionTargetForMode,
} from "@/domain/session/mode-target";

/** Switch session to a specific catalog lane and clear stale browse/search context. */
export function setSessionLane(
  stateManager: SessionStateManager,
  mode: ShellMode,
  providerRegistry?: SessionProviderLaneLookup,
): void {
  const state = stateManager.getState();
  if (state.mode === mode) {
    if (providerRegistry) {
      ensureSessionProviderMatchesLane(stateManager, providerRegistry);
    }
    return;
  }
  const configuredTarget = sessionTargetForMode(state, mode);
  const provider = providerRegistry
    ? resolveProviderIdForSessionLane(
        { ...state, mode: configuredTarget.mode, provider: configuredTarget.provider },
        providerRegistry,
      )
    : configuredTarget.provider;
  stateManager.dispatch({
    type: "SET_MODE",
    mode: configuredTarget.mode,
    provider,
  });
}

export function switchSessionMode(
  stateManager: SessionStateManager,
  providerRegistry?: SessionProviderLaneLookup,
  direction: ModeSwitchDirection = "forward",
): void {
  const target = getModeSwitchTarget(stateManager.getState(), direction);
  setSessionLane(stateManager, target.mode, providerRegistry);
}

/**
 * Until something has been watched, the lane someone picks is the one Kunai
 * opens in next time. After that the lane in /settings decides, so a detour
 * into anime for one evening does not move the front door.
 */
export async function rememberFirstLane(
  container: Pick<Container, "config" | "historyRepository" | "stateManager">,
): Promise<void> {
  const { mode } = container.stateManager.getState();
  if (container.config.defaultMode === mode) return;
  if (container.historyRepository.listRecent(1).length > 0) return;
  await container.config.update({ defaultMode: mode });
  await container.config.save();
}
