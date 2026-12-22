import { buildPickerActionContext, chooseFromListShell } from "@/app-shell/pickers";
import { openSessionProviderPicker } from "@/app-shell/provider-picker-overlay";
import { openRootOwnedOverlay } from "@/app-shell/root-overlay-bridge";
import type { Container } from "@/container";
import { toggleProviderSwitch } from "@/domain/provider/provider-switches";

import { persistSettingsDraft } from "../settings/persist";

type ProvidersHubChoice = "session" | "defaults" | "toggle" | "definitions";
type ProviderDefinitionsAction = "update" | "rollback" | "back";

export async function handleProviderPicker(container: Container): Promise<"handled"> {
  await openSessionProviderPicker(container);
  return "handled";
}

/** Single entry for /providers: session switch, sticky defaults, switches, or signed definitions. */
export async function handleProvidersHub(container: Container): Promise<"handled"> {
  const state = container.stateManager.getState();
  const currentName =
    container.providerRegistry.get(state.provider)?.metadata.name ?? state.provider;
  const laneLabel =
    state.mode === "anime" ? "anime" : state.mode === "youtube" ? "YouTube" : "series";
  const disabledCount = container.config.getRaw().disabledProviders.length;

  const choice = await chooseFromListShell<ProvidersHubChoice>({
    title: "Providers",
    subtitle: `${currentName} · ${laneLabel}${disabledCount > 0 ? ` · ${disabledCount} off` : ""} · session, defaults, switches, or definitions`,
    actionContext: buildPickerActionContext({
      container,
      taskLabel: "Sources",
      allowed: ["settings", "history", "diagnostics", "help", "about", "quit"],
    }),
    options: [
      {
        value: "session",
        label: "Switch for this session",
        detail: `Use another ${laneLabel} source until you quit`,
      },
      {
        value: "defaults",
        label: "Set defaults & priority",
        detail: "Which sources Kunai tries, and in what order",
      },
      {
        value: "toggle",
        label: "Turn sources on or off",
        detail: "Kunai never uses a source that is off",
      },
      {
        value: "definitions",
        label: "Source updates",
        detail: "Inspect signed hotfix revision, check for updates, or roll back",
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
  if (choice === "definitions") return handleProviderDefinitions(container);
  return "handled";
}

/** Inspect, update, or roll back signed provider definitions from inside the TUI. */
async function handleProviderDefinitions(container: Container): Promise<"handled"> {
  const {
    readProviderDefinitionsSnapshot,
    rollbackProviderDefinitionsFromShell,
    updateProviderDefinitionsFromShell,
  } = await import("@/app/providers/provider-definitions-actions");

  let statusNote = "";
  for (;;) {
    const snapshot = readProviderDefinitionsSnapshot();
    const revLine =
      snapshot.activeRevision !== null && snapshot.activeExpiresAt
        ? `Active rev ${snapshot.activeRevision} · expires ${snapshot.activeExpiresAt.slice(0, 10)}`
        : "Bundled definitions (no signed hotfix active)";
    const backupLine =
      snapshot.backupRevision !== null
        ? `Rollback available → rev ${snapshot.backupRevision}`
        : "No backup revision on disk";
    const action = await chooseFromListShell<ProviderDefinitionsAction>({
      title: "Source updates",
      subtitle: statusNote ? `${revLine} · ${statusNote}` : `${revLine} · ${backupLine}`,
      actionContext: buildPickerActionContext({
        container,
        taskLabel: "Source updates",
        allowed: ["settings", "diagnostics", "help", "quit"],
      }),
      options: [
        {
          value: "update",
          label: "Check & apply signed update",
          detail: container.config.getRaw().offlineMode
            ? "Offline mode is on. Turn it off to fetch updates"
            : "Get the latest fixes for sources now",
        },
        {
          value: "rollback",
          label: "Roll back to previous definitions",
          detail: backupLine,
        },
        {
          value: "back",
          label: "Done",
          detail: "Return to Kunai",
        },
      ],
    });
    if (!action || action === "back") return "handled";

    if (action === "update") {
      statusNote = await updateProviderDefinitionsFromShell(container);
      continue;
    }

    if (action === "rollback") {
      statusNote = await rollbackProviderDefinitionsFromShell(container);
    }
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
      title: "Sources on or off",
      subtitle: `${lane} · Enter turns one on or off, Esc when done`,
      actionContext: buildPickerActionContext({
        container,
        taskLabel: "Toggle provider",
        allowed: ["settings", "history", "diagnostics", "help", "about", "quit"],
      }),
      options: laneIds.map((id) => {
        const name = container.providerRegistry.get(id)?.metadata.name ?? id;
        const off = disabled.has(id.toLowerCase());
        return {
          value: id,
          label: `${off ? "○" : "●"} ${name}`,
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
