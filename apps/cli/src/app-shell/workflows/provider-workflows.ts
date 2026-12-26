import { buildPickerActionContext, chooseFromListShell } from "@/app-shell/pickers";
import { openSessionProviderPicker } from "@/app-shell/provider-picker-overlay";
import { openRootOwnedOverlay } from "@/app-shell/root-overlay-bridge";
import type { Container } from "@/container";
import { toggleProviderSwitch } from "@/domain/provider/provider-switches";
import { stremioAddonsEnabled } from "@/domain/provider/stremio-addons";

import { persistSettingsDraft } from "../settings/persist";

type ProvidersHubChoice = "session" | "defaults" | "toggle" | "definitions";
type SourceUpdatesAction = "update" | "undo" | "back";

async function handleProviderPicker(container: Container): Promise<"handled"> {
  await openSessionProviderPicker(container);
  return "handled";
}

/** Single entry for /providers: session switch, sticky defaults, switches, or updates. */
async function handleProvidersHub(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const currentName =
    container.providerRegistry.get(state.provider)?.metadata.name ?? state.provider;
  const laneLabel =
    state.mode === "anime" ? "anime" : state.mode === "youtube" ? "YouTube" : "series";
  const disabledCount = container.config.getRaw().disabledProviders.length;

  const choice = await chooseFromListShell<ProvidersHubChoice>({
    title: "Sources",
    subtitle: `${laneLabel === "YouTube" ? laneLabel : laneLabel.charAt(0).toUpperCase() + laneLabel.slice(1)} plays from ${currentName}${disabledCount > 0 ? `. ${disabledCount} turned off` : ""}`,
    actionContext: buildPickerActionContext({
      container,
      taskLabel: "Sources",
      allowed: ["settings", "history", "diagnostics", "help", "about", "quit"],
    }),
    options: [
      {
        value: "session",
        label: "Switch for now",
        detail: `Use another ${laneLabel} source until you quit`,
      },
      {
        value: "defaults",
        label: "Choose the order",
        detail: "Which source Kunai tries first, and after that",
      },
      {
        value: "toggle",
        label: "Turn some off",
        detail: "Kunai never uses a source that is off",
      },
      {
        value: "definitions",
        label: "Source updates",
        detail: "Get the latest fixes, or undo one",
      },
    ],
  });

  if (choice === "session") return handleProviderPicker(container);
  if (choice === "defaults") {
    await openRootOwnedOverlay(container, {
      type: "settings",
      initialSectionId: "section:providers",
    });
    return "handled";
  }
  if (choice === "toggle") return handleProviderToggles(container);
  if (choice === "definitions") return handleSourceUpdates(container);
  return "handled";
}

async function handleAddSource(container: Container): Promise<"handled"> {
  await openRootOwnedOverlay(container, {
    type: "settings",
    initialSectionId: stremioAddonsEnabled(container.config.getRaw())
      ? "stremioAddonAdd"
      : "experimentalStremioAddons",
  });
  return "handled";
}

/** `/sources` shows the lanterns; `/providers` holds the order, switches and updates. */
export const sourceActions = {
  provider: handleProviderPicker,
  providers: handleProvidersHub,
  "add-source": handleAddSource,
};

/** See which sources are in use, check for fixes, or undo the last update. */
async function handleSourceUpdates(container: Container): Promise<"handled"> {
  const { checkForSourceUpdates, undoSourceUpdate } =
    await import("@/app/providers/source-refresh");
  let note = "";
  for (;;) {
    const { offlineMode, sourceUpdates } = container.config.getRaw();
    const revision = container.sourceUpdates.revision();
    const inUse = revision
      ? `Updated ${new Date(revision * 1000).toLocaleDateString()}`
      : "The sources this version came with";
    const action = await chooseFromListShell<SourceUpdatesAction>({
      title: "Source updates",
      subtitle: note ? `${inUse}. ${note}` : inUse,
      actionContext: buildPickerActionContext({
        container,
        taskLabel: "Source updates",
        allowed: ["settings", "diagnostics", "help", "quit"],
      }),
      options: [
        {
          value: "update",
          label: "Check now",
          detail: offlineMode
            ? "Offline mode is on. Turn it off to check"
            : sourceUpdates
              ? "Kunai also checks by itself every few hours"
              : "Kunai does not check by itself. You can change that in Settings",
        },
        {
          value: "undo",
          label: "Undo the last update",
          detail: "Use this if a source got worse",
        },
        { value: "back", label: "Done" },
      ],
    });
    if (!action || action === "back") return "handled";
    note =
      action === "update"
        ? await checkForSourceUpdates(container)
        : await undoSourceUpdate(container);
  }
}

/** Loop a per-provider on/off checklist until dismissed. */
async function handleProviderToggles(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const lane = state.mode === "anime" ? "anime" : state.mode === "youtube" ? "youtube" : "series";
  const laneIds = container.providerRegistry
    .getAllIds()
    .filter((id) => container.providerRegistry.getMetadata(id)?.providerLane === lane);
  for (;;) {
    const disabled = new Set(
      container.config.getRaw().disabledProviders.map((entry) => entry.trim().toLowerCase()),
    );
    const picked = await chooseFromListShell<string>({
      title: "Turn sources on or off",
      subtitle: "",
      actionContext: buildPickerActionContext({
        container,
        taskLabel: "Sources",
        allowed: ["settings", "history", "diagnostics", "help", "about", "quit"],
      }),
      options: laneIds.map((id) => {
        const name = container.providerRegistry.get(id)?.metadata.name ?? id;
        const off = disabled.has(id.toLowerCase());
        return {
          value: id,
          label: name,
          detail: off ? "Off" : "On",
        };
      }),
    });
    if (!picked) return "handled";
    // Same write path as Settings (`persistSettingsDraft` →
    // `applySettingsToRuntime`): a bare `config.update` would persist the
    // switch but leave the live registry serving the old enabled set.
    const config = container.config.getRaw();
    await persistSettingsDraft(
      container,
      { ...config, disabledProviders: toggleProviderSwitch(config.disabledProviders, picked) },
      config,
    );
  }
}

export async function handleResetProviderHealth(container: Container): Promise<"handled"> {
  const { applyProviderHealthResetScope, buildProviderHealthResetOptions } =
    await import("@/services/playback/provider-health-reset");
  const scope = await chooseFromListShell({
    title: "Forget source failures?",
    subtitle: "Kunai will try sources again that failed before.",
    options: buildProviderHealthResetOptions(container),
  });
  if (!scope) return "handled";
  await applyProviderHealthResetScope(container, scope);
  return "handled";
}

export async function handleForgetTitleProviderPreference(
  container: Container,
): Promise<"handled"> {
  const state = container.stateManager.getState();
  const title = state.currentTitle;
  if (!title) {
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Select a title first.",
    });
    return "handled";
  }

  const { clearTitleProviderPreference } = await import("@/app/playback/playback-provider-switch");
  const cleared = await clearTitleProviderPreference(container, title, state.mode);
  container.stateManager.dispatch({
    type: "SET_PLAYBACK_FEEDBACK",
    note: cleared
      ? `No longer prefers a source for ${title.name}.`
      : `No preferred source for ${title.name}.`,
  });
  return "handled";
}
