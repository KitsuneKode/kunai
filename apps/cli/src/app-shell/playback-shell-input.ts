import type { LineEditorKey } from "@/app-shell/line-editor";
import type { PlayerMove } from "@/domain/playback/player-move";

import { resolveKeybinding, resolvePlaybackBindingEffect } from "./keybinding-runtime";
import { KEYBINDINGS } from "./keybindings";
import type { ShellAction } from "./types";

export type PlaybackShellInputHandlers = {
  readonly onCancel?: () => void;
  readonly onStop?: () => void;
  readonly onRecover?: () => void;
  readonly onReloadSubtitles?: () => void;
  readonly onNext?: () => void;
  readonly onPrevious?: () => void;
  readonly onSkipSegment?: () => void;
  readonly onMove?: (move: PlayerMove) => void;
  readonly onPickEpisode?: () => void;
  readonly onPickSource?: () => void;
  readonly onPickQuality?: () => void;
  readonly onReturnToSearch?: () => void;
  readonly onToggleAutoplay?: () => void;
  readonly onToggleAutoskip?: () => void;
  readonly onStopAfterCurrent?: () => void;
  readonly onToggleFavorite?: () => void;
  readonly onFallback?: () => void;
  readonly onCommandAction?: (action: ShellAction) => void;
};

export type PlaybackShellInputContext = {
  readonly operation: "resolving" | "playing" | "loading";
  readonly cancellable: boolean;
  readonly fallbackAvailable: boolean;
  readonly canOpenSourcePicker: boolean;
  /** Pre-playback failure / stall recovery surface. */
  readonly recoveryViewActive: boolean;
  /** Active playback with stall or issue copy (r/f/o/d row). */
  readonly playbackTroubleActive: boolean;
  /** Seconds, once the player has said. */
  readonly duration?: number;
  readonly handlers: PlaybackShellInputHandlers;
};

export type PlaybackShellInputEffect =
  | { readonly kind: "cancel" }
  | { readonly kind: "stop" }
  | { readonly kind: "recover" }
  | { readonly kind: "fallback" }
  | { readonly kind: "pick-source" }
  | { readonly kind: "pick-episode" }
  | { readonly kind: "pick-quality" }
  | { readonly kind: "next" }
  | { readonly kind: "previous" }
  | { readonly kind: "skip-segment" }
  | { readonly kind: "move"; readonly move: PlayerMove }
  | { readonly kind: "reload-subtitles" }
  | { readonly kind: "return-to-search" }
  | { readonly kind: "toggle-autoplay" }
  | { readonly kind: "toggle-autoskip" }
  | { readonly kind: "stop-after-current" }
  | { readonly kind: "toggle-favorite" }
  | { readonly kind: "toggle-memory-panel" }
  | { readonly kind: "shell-action"; readonly action: ShellAction };

function normalizedKey(input: string): string {
  return input.toLowerCase();
}

function resolveRecoveryOrTroubleKeys(
  rawInput: string,
  key: string,
  ctx: PlaybackShellInputContext,
): PlaybackShellInputEffect | null {
  const { handlers } = ctx;
  if (key === "r" && handlers.onRecover) return { kind: "recover" };
  // Fallback is Shift+F on purpose — a provider switch must never fire from a
  // stray lowercase keypress, so only the raw uppercase input qualifies.
  if (rawInput === "F" && ctx.fallbackAvailable && handlers.onFallback) {
    return { kind: "fallback" };
  }
  if (key === "o" && ctx.canOpenSourcePicker && handlers.onPickSource)
    return { kind: "pick-source" };
  if (key === "d" && handlers.onCommandAction) {
    return { kind: "shell-action", action: "diagnostics" };
  }
  return null;
}

function resolveBootstrapKeys(
  _input: string,
  key: string,
  ctx: PlaybackShellInputContext,
): PlaybackShellInputEffect | null {
  const { handlers } = ctx;
  if (key === "g" && handlers.onCommandAction) {
    return { kind: "shell-action", action: "settings" };
  }
  if (key === "h" && handlers.onCommandAction) {
    return { kind: "shell-action", action: "history" };
  }
  return null;
}

function resolvePlayingKeys(
  input: string,
  key: string,
  ctx: PlaybackShellInputContext,
): PlaybackShellInputEffect | null {
  const { handlers } = ctx;
  if (key === "r" && handlers.onRecover) return { kind: "recover" };
  if (/^\d$/.test(input) && ctx.duration && handlers.onMove) {
    return { kind: "move", move: { kind: "go", to: (Number(input) / 10) * ctx.duration } };
  }
  return null;
}

/**
 * A key pressed in the mpv window, by keybinding id: the same effect the key
 * has in the terminal, so the two windows share one definition of each key.
 */
export function resolvePlayerKeyRequest(
  bindingId: string,
  ctx: PlaybackShellInputContext,
): PlaybackShellInputEffect | null {
  const binding = KEYBINDINGS.find(
    (candidate) =>
      candidate.id === bindingId && (candidate.scope === "player" || candidate.scope === "loading"),
  );
  if (!binding) return null;
  return resolvePlaybackBindingEffect(binding, {
    isPlaying: ctx.operation === "playing",
    cancellable: ctx.cancellable,
    fallbackAvailable: ctx.fallbackAvailable,
    canOpenSourcePicker: ctx.canOpenSourcePicker,
    handlers: ctx.handlers,
  });
}

export function resolvePlaybackShellInput(
  input: string,
  key: LineEditorKey,
  ctx: PlaybackShellInputContext,
): PlaybackShellInputEffect | null {
  const normalized = normalizedKey(input);
  // Ctrl+G is not g. Chords only ever match a binding that names them.
  const chord = key.ctrl === true || key.meta === true;
  const isPlaying = ctx.operation === "playing";
  const scopes: readonly import("./keybindings").KeyScope[] = isPlaying
    ? ["player"]
    : ["loading", "player"];
  const binding = resolveKeybinding(scopes, input, key);

  if (ctx.recoveryViewActive || ctx.playbackTroubleActive) {
    const recoveryEffect = binding
      ? resolvePlaybackBindingEffect(binding, {
          isPlaying,
          cancellable: ctx.cancellable,
          fallbackAvailable: ctx.fallbackAvailable,
          canOpenSourcePicker: ctx.canOpenSourcePicker,
          handlers: ctx.handlers,
        })
      : chord
        ? null
        : resolveRecoveryOrTroubleKeys(input, normalized, ctx);
    if (recoveryEffect) return recoveryEffect;
  }

  if (binding) {
    const bindingEffect = resolvePlaybackBindingEffect(binding, {
      isPlaying,
      cancellable: ctx.cancellable,
      fallbackAvailable: ctx.fallbackAvailable,
      canOpenSourcePicker: ctx.canOpenSourcePicker,
      handlers: ctx.handlers,
    });
    if (bindingEffect) return bindingEffect;
  }

  if (chord) return null;
  if (!isPlaying) {
    return resolveBootstrapKeys(input, normalized, ctx);
  }

  return resolvePlayingKeys(input, normalized, ctx);
}

export function applyPlaybackShellInputEffect(
  effect: PlaybackShellInputEffect,
  handlers: PlaybackShellInputHandlers,
  onToggleMemoryPanel?: () => void,
): void {
  switch (effect.kind) {
    case "cancel":
      handlers.onCancel?.();
      return;
    case "stop":
      handlers.onStop?.();
      return;
    case "recover":
      handlers.onRecover?.();
      return;
    case "fallback":
      handlers.onFallback?.();
      return;
    case "pick-source":
      handlers.onPickSource?.();
      return;
    case "pick-episode":
      handlers.onPickEpisode?.();
      return;
    case "pick-quality":
      handlers.onPickQuality?.();
      return;
    case "next":
      handlers.onNext?.();
      return;
    case "previous":
      handlers.onPrevious?.();
      return;
    case "skip-segment":
      handlers.onSkipSegment?.();
      return;
    case "move":
      handlers.onMove?.(effect.move);
      return;
    case "reload-subtitles":
      handlers.onReloadSubtitles?.();
      return;
    case "return-to-search":
      handlers.onReturnToSearch?.();
      return;
    case "toggle-autoplay":
      handlers.onToggleAutoplay?.();
      return;
    case "toggle-autoskip":
      handlers.onToggleAutoskip?.();
      return;
    case "stop-after-current":
      handlers.onStopAfterCurrent?.();
      return;
    case "toggle-favorite":
      handlers.onToggleFavorite?.();
      return;
    case "toggle-memory-panel":
      onToggleMemoryPanel?.();
      return;
    case "shell-action":
      handlers.onCommandAction?.(effect.action);
      return;
    default: {
      const _exhaustive: never = effect;
      return _exhaustive;
    }
  }
}
