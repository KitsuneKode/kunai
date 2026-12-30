import type { Container } from "@/container";
import { getDesignThemeName, setDesignTheme } from "@kunai/design";
import { useInput } from "ink";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { plainTimerAllowed } from "../plain-mode";
import { useStagePageSpace } from "../stage/stage-page";
import { buildSettingsPage, resolveSettingsInitialLocation } from "./build-page";
import { buildSettingsSubmenuView } from "./build-submenu";
import { handleSettingsKey, resolveTextConfirmChoice, type SettingsKeyResult } from "./controller";
import { clampSelectedIndex } from "./navigation";
import { createSettingsDraftWriter } from "./persist";
import { handleSettingsPointer } from "./pointer";
import { buildSettingsRegistryContext, readSettingsConfig } from "./registry-context";
import { settingsEqual } from "./settings-equal";
import { SettingsOverlay } from "./SettingsOverlay";
import { createSettingsUiState } from "./state";
import type { SettingsUiState } from "./types";

export function isSettingsCancelKey(
  input: string,
  key: { readonly escape?: boolean; readonly ctrl?: boolean; readonly meta?: boolean },
): boolean {
  return Boolean(key.escape) || (!key.ctrl && !key.meta && input.toLowerCase() === "q");
}

export function SettingsShell({
  container,
  commandMode,
  panel,
  status,
  initialSectionId,
  onClose,
  onStatus,
}: {
  readonly container: Container;
  readonly commandMode: boolean;
  /** The command list, while it is open. */
  readonly panel?: ReactNode;
  readonly status: string | null;
  readonly initialSectionId?: string;
  readonly onClose: () => void;
  readonly onStatus: (message: string | null) => void;
}) {
  const activeActionRef = useRef<{ id: string; controller: AbortController } | null>(null);
  const inspectAbortRef = useRef<AbortController | null>(null);
  const [state, setState] = useState<SettingsUiState>(() => {
    // Seed the draft from the live consent too — a standalone `kunai addons
    // disable` between startup and opening Settings must show "off".
    const base = createSettingsUiState(readSettingsConfig(container));
    const ctx = buildSettingsRegistryContext(container, base.draft);
    const { activeSectionIndex, selectedIndex } = resolveSettingsInitialLocation(
      ctx,
      initialSectionId,
    );
    return {
      ...base,
      activeSectionIndex,
      selectedIndex,
    };
  });

  // The writer's baseline is the exact snapshot the draft was seeded from, so
  // an enable pick diffs to a real patch even when the file changed outside.
  const { snapshot } = state;
  const persistence = useMemo(
    () => createSettingsDraftWriter(container, snapshot),
    // snapshot is fixed at init; the writer only ever needs the seed.
    [container, snapshot],
  );
  const draftRef = useRef(state.draft);
  const debouncedDraft = useRef<SettingsUiState["draft"] | null>(null);

  /**
   * Actions change things the draft cannot see.
   *
   * Connecting a tracker mutates adapter state, not config — so a context
   * memoized on the draft alone kept reporting "not connected" after a
   * successful connect. `revision` is bumped whenever an action completes,
   * which is exactly when out-of-band state may have moved.
   */
  const registryCtx = useMemo(() => {
    // Read so the dependency is honest: its only job is to re-run this after an
    // action, which is when adapter state the draft cannot see may have moved.
    void state.revision;
    return buildSettingsRegistryContext(container, state.draft);
    // oxlint-disable-next-line react/memo-dependencies -- revision re-runs this after actions (see comment above)
  }, [container, state.draft, state.revision]);

  const page = useMemo(
    () =>
      buildSettingsPage(registryCtx, {
        searchQuery: state.searchQuery,
        activeSectionIndex: state.activeSectionIndex,
      }),
    [registryCtx, state.searchQuery, state.activeSectionIndex],
  );

  const runAction = useCallback(
    async (actionId: string) => {
      if (activeActionRef.current) return;
      const def = page.defById.get(actionId);
      if (!def || def.kind !== "action") {
        setState((current) => ({ ...current, busy: false, activeActionId: null }));
        return;
      }
      const controller = new AbortController();
      // Input can arrive again before React commits the busy render.
      const activeAction = { id: actionId, controller };
      activeActionRef.current = activeAction;
      try {
        // Pending reorder edits and action refreshes share the same queue.
        await persistence.save(draftRef.current);
        const message = await persistence.action(
          () => def.run(registryCtx, { signal: controller.signal, onStatus }),
          (draft) => {
            draftRef.current = draft;
            setState((current) => ({ ...current, draft }));
          },
        );
        if (message) onStatus(message);
        // An action's message is its result, not a failure. Storing it in
        // `error` is what painted "Connected to AniList as @you." in red.
        setState((current) => ({
          ...current,
          busy: false,
          activeActionId: null,
          error: null,
          revision: current.revision + 1,
        }));
      } catch (error) {
        if (controller.signal.aborted) {
          onStatus("Action cancelled.");
          setState((current) => ({
            ...current,
            busy: false,
            activeActionId: null,
            error: null,
          }));
          return;
        }
        setState((current) => ({
          ...current,
          busy: false,
          activeActionId: null,
          error: `Action failed: ${String(error)}`,
        }));
      } finally {
        if (activeActionRef.current === activeAction) activeActionRef.current = null;
      }
    },
    [onStatus, page.defById, persistence, registryCtx],
  );

  // A failed save must reach the user and the support bundle, not vanish into
  // a void promise: settings silently not sticking is otherwise undiagnosable.
  const saveDraft = useCallback(
    async (draft: SettingsUiState["draft"], phase: "editing" | "closing") => {
      try {
        await persistence.save(draft);
        if (phase === "editing") {
          setState((current) => ({ ...current, revision: current.revision + 1 }));
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        container.diagnosticsService.record({
          category: "session",
          message:
            phase === "closing"
              ? "Settings draft lost on close: final persist failed"
              : "Settings persist failed",
          context: { error: detail },
        });
        if (phase === "editing") {
          setState((current) => ({ ...current, error: `Couldn't save settings: ${detail}` }));
        }
      }
    },
    [container, persistence],
  );

  // The debounced save below dies with the shell: exiting settings within
  // 300ms of the last edit silently dropped the draft. Flush best-effort on
  // unmount; persistSettingsDraft no-ops when nothing changed.
  /** Theme active before a submenu preview began — restored on Esc/unmount. */
  const themePreviewOriginRef = useRef<string | null>(null);
  useEffect(() => {
    draftRef.current = state.draft;
  }, [state.draft]);
  useEffect(
    () => () => {
      void saveDraft(draftRef.current, "closing");
      // Preview is transient; only a confirmed choice persists the theme.
      if (themePreviewOriginRef.current !== null) {
        setDesignTheme(themePreviewOriginRef.current);
        themePreviewOriginRef.current = null;
      }
    },
    [saveDraft],
  );

  useEffect(() => {
    // Immediate edits already submitted their write. A second timer could
    // silently retry a rejected choice before the user acts or closes Settings.
    if (state.draft !== debouncedDraft.current) return;
    if (settingsEqual(state.draft, container.config.getRaw())) return;
    if (!plainTimerAllowed("functional")) return;
    const next = state.draft;
    const timer = setTimeout(() => {
      void saveDraft(next, "editing");
    }, 300);
    return () => clearTimeout(timer);
  }, [state.draft, container, saveDraft]);

  useEffect(
    () => () => {
      activeActionRef.current?.controller.abort();
      inspectAbortRef.current?.abort();
    },
    [],
  );

  const runTextInspect = useCallback(
    async (settingId: string, buffer: string) => {
      inspectAbortRef.current?.abort();
      const def = page.defById.get(settingId);
      if (!def || def.kind !== "text" || !def.inspect) return;
      const controller = new AbortController();
      inspectAbortRef.current = controller;
      try {
        const result = await def.inspect(buffer, registryCtx, controller.signal);
        if (controller.signal.aborted || inspectAbortRef.current !== controller) return;
        setState((current) => {
          if (!current.inputMode.active || current.inputMode.settingId !== settingId) {
            return current;
          }
          if (!result.ok) {
            return {
              ...current,
              error: result.reason,
              inputMode: { ...current.inputMode, checking: false, confirm: undefined },
            };
          }
          return {
            ...current,
            error: null,
            inputMode: {
              ...current.inputMode,
              checking: false,
              confirm: {
                summary: result.summary,
                canonicalValue: result.canonicalValue,
                displayName: result.displayName,
                defaultKeep: result.defaultKeep,
                choiceIndex: 0,
              },
            },
          };
        });
      } catch {
        if (controller.signal.aborted || inspectAbortRef.current !== controller) return;
        setState((current) =>
          current.inputMode.active && current.inputMode.settingId === settingId
            ? {
                ...current,
                error: "The source could not be reached.",
                inputMode: { ...current.inputMode, checking: false, confirm: undefined },
              }
            : current,
        );
      } finally {
        if (inspectAbortRef.current === controller) inspectAbortRef.current = null;
      }
    },
    [page.defById, registryCtx],
  );

  const applyResult = (result: SettingsKeyResult) => {
    if (!result.handled || activeActionRef.current) return;
    // Theme live preview: while the theme enum submenu is open, repaint on
    // highlight so the whole shell shows the palette, not a swatch. On
    // close, Enter's persist applies the pick; Esc restores the theme that
    // was active before previewing — `KUNAI_THEME`'s mask included.
    if (result.state.submenuId === "theme") {
      const submenu = buildSettingsSubmenuView("theme", registryCtx, page.defById);
      const choice =
        submenu?.choices[clampSelectedIndex(result.state.selectedIndex, submenu.choices.length)];
      if (choice && choice.value !== getDesignThemeName()) {
        if (themePreviewOriginRef.current === null) {
          themePreviewOriginRef.current = getDesignThemeName();
        }
        setDesignTheme(choice.value);
      }
    } else if (state.submenuId === "theme") {
      const origin = themePreviewOriginRef.current;
      themePreviewOriginRef.current = null;
      setDesignTheme(
        result.persist ? result.state.draft.theme : (origin ?? result.state.draft.theme),
      );
    }

    if (result.persist) {
      debouncedDraft.current = result.persist === "debounced" ? result.state.draft : null;
    }
    setState(result.state);
    if (result.statusMessage !== undefined) {
      onStatus(result.statusMessage);
    }
    if (result.closeOverlay) {
      onClose();
      return;
    }
    if (result.persist === "immediate") {
      void saveDraft(result.state.draft, "editing");
    }
    if (result.runActionId) {
      void runAction(result.runActionId);
    }
    if (result.inspectInput) {
      void runTextInspect(result.inspectInput.settingId, result.inspectInput.buffer);
    }
  };

  useInput(
    (input, key) => {
      if (commandMode) return;
      if (state.inputMode.active && state.inputMode.checking) {
        if (key.escape) {
          inspectAbortRef.current?.abort();
          inspectAbortRef.current = null;
          setState((current) =>
            current.inputMode.active
              ? {
                  ...current,
                  error: null,
                  inputMode: { ...current.inputMode, checking: false, confirm: undefined },
                }
              : current,
          );
        }
        return;
      }
      const activeActionId = activeActionRef.current?.id ?? state.activeActionId;
      if (state.busy || activeActionRef.current) {
        const activeDef = activeActionId ? page.defById.get(activeActionId) : null;
        if (
          isSettingsCancelKey(input, key) &&
          activeDef?.kind === "action" &&
          activeDef.cancellable
        ) {
          activeActionRef.current?.controller.abort();
          onStatus("Cancelling…");
        }
        return;
      }
      const result = handleSettingsKey(input, key, state, { container, registryCtx });
      if (!result.handled) return;

      applyResult(result);
    },
    { isActive: !commandMode },
  );

  const space = useStagePageSpace(state.submenuId === null && state.searchQuery.trim() === "");
  const running = state.activeActionId ? page.defById.get(state.activeActionId) : undefined;

  return (
    <SettingsOverlay
      page={page}
      state={state}
      registryCtx={registryCtx}
      space={space}
      error={state.error}
      status={status}
      cancellable={running?.kind === "action" && running.cancellable === true}
      panel={panel}
      onConfirmChoice={
        !commandMode && state.inputMode.active && state.inputMode.confirm
          ? (keep) => {
              const def = state.inputMode.active
                ? page.defById.get(state.inputMode.settingId)
                : undefined;
              if (def?.kind === "text") applyResult(resolveTextConfirmChoice(state, def, keep));
            }
          : undefined
      }
      pointer={
        commandMode || state.busy
          ? undefined
          : (event) => applyResult(handleSettingsPointer(event, state, { container, registryCtx }))
      }
    />
  );
}
