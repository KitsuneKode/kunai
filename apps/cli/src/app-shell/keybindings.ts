import type { LineEditorKey } from "@/app-shell/line-editor";

import type {
  HelpSection,
  KeyBinding,
  KeyChord,
  KeyHint,
  KeyScope,
  PublicShortcutMetadata,
} from "./keybinding-types";
import { WHILE_PLAYING_KEYBINDINGS } from "./mpv-window-keys";

/**
 * Single source of truth for raw key chords (Esc / arrows / Enter / `/` / `?`, the
 * mpv-window playback keys, and the post-play footer keys), distinct from the
 * slash-command registry in `domain/session/command-registry` (which owns `/command`
 * palette entries). The `?` help overlay reads {@link helpSections} and the footer
 * hint row reads {@link footerHints}, so what is documented can never drift from the
 * keys that are actually bound.
 *
 * The "player" scope is the mpv window's key map too: `assets/mpv/kunai-bridge.lua`
 * binds each key to the same action (or sends `key:<id>` for the terminal to run),
 * and `mpv-bridge-keys.test.ts` checks the two agree.
 */

export type * from "./keybinding-types";

const NAMED_LABELS: Partial<Record<keyof LineEditorKey, string>> = {
  escape: "Esc",
  return: "Enter",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Del",
  upArrow: "↑",
  downArrow: "↓",
  leftArrow: "←",
  rightArrow: "→",
  home: "Home",
  end: "End",
};

export const KEYBINDINGS: readonly KeyBinding[] = [
  // ── Global — reachable from every surface ──
  {
    id: "command-palette",
    chord: { input: "/" },
    label: "Open the list of commands",
    hintLabel: "commands",
    scope: "global",
    group: "Everywhere",
    footerPriority: 20,
    docs: { tier: "core", order: 10 },
  },
  {
    id: "help",
    chord: { input: "?" },
    label: "Show this help",
    hintLabel: "help",
    scope: "global",
    group: "Everywhere",
    footerPriority: 40,
    commandId: "help",
    docs: { tier: "core", order: 20 },
  },
  {
    id: "back",
    chord: { named: "escape" },
    label: "Go back, or clear what you typed",
    hintLabel: "back",
    scope: "global",
    group: "Everywhere",
    footerPriority: 30,
    docs: { tier: "core", order: 30 },
  },
  {
    id: "quit",
    chord: { input: "c", ctrl: true },
    label: "Quit",
    hintLabel: "quit",
    scope: "global",
    group: "Everywhere",
    footerPriority: 50,
    docs: { tier: "core", order: 100 },
  },
  {
    // Contextual: only live while a session-undo strip is showing. Each
    // surface resolves Ctrl+Z through the journal's `hasLiveUndo()` gate, so the
    // registry documents the key but never matches it here.
    id: "session-undo",
    chord: { input: "z", ctrl: true },
    display: "Ctrl+Z",
    label: "Undo what the top line says you just did",
    hintLabel: "undo",
    scope: "global",
    group: "Everywhere",
    helpOnly: true,
  },

  // ── Editing — handled by the line editor; documented here, not matched ──
  {
    id: "edit-home-end",
    chord: { input: "a", ctrl: true },
    display: "Ctrl+A, Ctrl+E",
    label: "Go to the start or end of the text",
    scope: "editing",
    group: "Editing",
    helpOnly: true,
  },
  {
    id: "edit-delete-word",
    chord: { input: "w", ctrl: true },
    label: "Delete the word before the cursor",
    scope: "editing",
    group: "Editing",
    helpOnly: true,
  },
  {
    id: "edit-word-move",
    chord: { named: "leftArrow", ctrl: true },
    display: "Ctrl+←, Ctrl+→",
    label: "Move one word",
    scope: "editing",
    group: "Editing",
    helpOnly: true,
  },

  // ── Browse — letters always search, so every key here is an arrow or a chord ──
  {
    id: "browse-type",
    chord: { input: "a" },
    display: "A–Z",
    label: "Type anywhere to search",
    scope: "browse",
    group: "While browsing",
    helpOnly: true,
  },
  {
    id: "browse-nav",
    chord: { named: "downArrow" },
    display: "↑↓",
    label: "Move through results",
    scope: "browse",
    group: "While browsing",
    helpOnly: true,
  },
  {
    id: "browse-open",
    chord: { named: "return" },
    label: "Play the highlighted title",
    hintLabel: "play",
    scope: "browse",
    group: "While browsing",
    footerPriority: 10,
    docs: { tier: "core", order: 50 },
  },
  {
    id: "browse-mode",
    chord: { named: "tab" },
    display: "Tab, Shift+Tab",
    label: "Switch between series, anime and YouTube",
    hintLabel: "mode",
    scope: "browse",
    group: "While browsing",
    footerPriority: 15,
    docs: { tier: "core", order: 40 },
  },
  {
    id: "browse-details",
    chord: { named: "rightArrow" },
    display: "→ or Space",
    label: "Show title details",
    hintLabel: "details",
    scope: "browse",
    group: "While browsing",
    docs: { tier: "surface", order: 200 },
  },
  {
    id: "browse-details-ctrl",
    chord: { input: "o", ctrl: true },
    display: "Ctrl+O",
    label: "Show title details from the search box",
    hintLabel: "details",
    scope: "browse",
    group: "While browsing",
    docs: { tier: "surface", order: 210 },
  },
  {
    id: "browse-download",
    chord: { input: "d", ctrl: true },
    display: "Ctrl+D",
    label: "Download the highlighted title",
    hintLabel: "download",
    scope: "browse",
    group: "While browsing",
    docs: { tier: "surface", order: 220 },
  },
  {
    id: "browse-save",
    chord: { input: "s", ctrl: true },
    display: "Ctrl+S",
    label: "Save the highlighted title for later",
    hintLabel: "save",
    scope: "browse",
    group: "While browsing",
    docs: { tier: "surface", order: 230 },
  },
  {
    id: "browse-not-interested",
    chord: { input: "x", ctrl: true },
    display: "Ctrl+X",
    label: "Stop suggesting the highlighted title",
    hintLabel: "not interested",
    scope: "browse",
    group: "While browsing",
    docs: { tier: "surface", order: 240 },
  },
  {
    id: "browse-trending",
    chord: { input: "t", ctrl: true },
    label: "Reload trending results",
    hintLabel: "trending",
    scope: "browse",
    group: "While browsing",
    docs: { tier: "surface", order: 260 },
  },
  {
    id: "browse-filter",
    chord: { input: "f", ctrl: true },
    label: "Filter these results",
    hintLabel: "narrow",
    scope: "browse",
    group: "While browsing",
    docs: { tier: "surface", order: 270 },
  },

  // ── In player — mpv window; mirrors kunai-bridge.lua ──
  {
    id: "player-stop",
    chord: { input: "q" },
    label: "Stop playback",
    hintLabel: "stop",
    scope: "player",
    group: "In the player",
    footerPriority: 5,
    docs: { tier: "surface", order: 310 },
  },
  {
    id: "player-next",
    chord: { input: "n" },
    display: "n, Shift+N",
    label: "Next episode",
    hintLabel: "next",
    scope: "player",
    group: "In the player",
    footerPriority: 10,
    docs: { tier: "core", order: 80 },
  },
  {
    id: "player-previous",
    chord: { input: "p" },
    display: "p, Shift+P",
    label: "Previous episode",
    hintLabel: "prev",
    scope: "player",
    group: "In the player",
    footerPriority: 15,
    docs: { tier: "core", order: 90 },
  },
  {
    id: "player-fallback",
    // Deliberate chord: switching providers mid-session is disruptive, so it
    // must not fire from a stray keypress the way a bare `f` could.
    chord: { input: "F", shift: true },
    label: "Try the next source",
    hintLabel: "fallback",
    scope: "player",
    group: "In the player",
    footerPriority: 20,
    docs: { tier: "core", order: 60 },
  },
  {
    // `l`, not browse's `f`. In the player `Shift+F` is the provider fallback, and
    // `keybindings.test.ts` deliberately locks out an unshifted `f` so a
    // slipped shift cannot sit between "favourite this" and "switch provider
    // mid-session" — two actions with very different costs. `l` is free across
    // the loading and player scopes and is the common "like" key elsewhere, so
    // the divergence from browse buys a real safety property rather than
    // costing consistency for nothing.
    id: "player-favorite",
    chord: { input: "l" },
    label: "Add the current title to favorites, or remove it",
    hintLabel: "favorite",
    scope: "player",
    group: "In the player",
    commandId: "bookmark",
    footerPriority: 55,
    docs: { tier: "surface", order: 335 },
  },
  {
    id: "player-source",
    chord: { input: "o" },
    label: "Choose source",
    hintLabel: "source",
    scope: "player",
    group: "In the player",
    footerPriority: 25,
    docs: { tier: "surface", order: 320 },
  },
  {
    id: "player-episode",
    chord: { input: "e" },
    label: "Choose episode",
    hintLabel: "episodes",
    scope: "player",
    group: "In the player",
    footerPriority: 30,
    docs: { tier: "surface", order: 330 },
  },
  {
    id: "player-skip",
    chord: { input: "b" },
    label: "Skip the intro, recap or credits",
    scope: "player",
    group: "In the player",
    docs: { tier: "surface", order: 340 },
  },
  {
    id: "player-reload-subtitles",
    chord: { input: "s" },
    label: "Reload subtitles",
    scope: "player",
    group: "In the player",
    docs: { tier: "surface", order: 345 },
  },
  {
    id: "player-return-search",
    chord: { input: "S" },
    display: "Shift+S",
    label: "Return to search",
    scope: "player",
    group: "In the player",
    docs: { tier: "surface", order: 350 },
  },
  {
    id: "player-autoplay",
    chord: { input: "a" },
    label: "Play the next episode by itself, or not",
    hintLabel: "autoplay",
    scope: "player",
    group: "In the player",
    footerPriority: 35,
    docs: { tier: "surface", order: 360 },
  },
  {
    id: "player-autoskip",
    chord: { input: "u" },
    label: "Skip intros by itself, or not",
    hintLabel: "autoskip",
    scope: "player",
    group: "In the player",
    footerPriority: 40,
    docs: { tier: "surface", order: 370 },
  },
  {
    id: "player-stop-after-current",
    chord: { input: "x" },
    label: "Stop after current episode",
    hintLabel: "stop after",
    scope: "player",
    group: "In the player",
    footerPriority: 45,
    docs: { tier: "surface", order: 380 },
  },
  {
    id: "title-control-menu",
    chord: { input: "m" },
    label: "Everything you can do with this title",
    hintLabel: "menu",
    scope: "player",
    group: "In the player",
    footerPriority: 28,
    docs: { tier: "core", order: 70 },
  },
  {
    id: "player-memory",
    chord: { input: "m" },
    display: "/memory",
    label: "Show or hide how much memory Kunai uses",
    scope: "player",
    group: "In the player",
    helpOnly: true,
  },
  {
    id: "player-diagnostics",
    chord: { input: "d" },
    label: "Open diagnostics",
    scope: "player",
    group: "In the player",
    docs: { tier: "surface", order: 390 },
  },
  {
    id: "player-quality",
    chord: { input: "k" },
    display: "k, Shift+K",
    label: "Choose quality",
    hintLabel: "quality",
    scope: "player",
    group: "In the player",
    docs: { tier: "surface", order: 400 },
  },
  {
    id: "player-refresh",
    chord: { input: "r", ctrl: true },
    label: "Load the stream again",
    scope: "player",
    group: "In the player",
    docs: { tier: "surface", order: 410 },
  },
  {
    id: "player-resume-seek",
    chord: { input: "r", meta: true },
    display: "Alt+R",
    label: "Resume to your saved position",
    scope: "player",
    group: "In the player",
    docs: { tier: "surface", order: 420 },
  },
  ...WHILE_PLAYING_KEYBINDINGS,

  // ── Post-play — terminal footer ──
  {
    id: "post-continue",
    chord: { input: "n" },
    label: "Continue / next",
    hintLabel: "continue",
    scope: "postPlayback",
    group: "After playback",
    footerPriority: 10,
    docs: { tier: "surface", order: 500 },
  },
  {
    id: "post-quit",
    chord: { input: "q" },
    label: "Quit post-playback",
    hintLabel: "quit",
    scope: "postPlayback",
    group: "After playback",
  },
  {
    id: "post-replay",
    chord: { input: "r" },
    label: "Replay this episode",
    hintLabel: "replay",
    scope: "postPlayback",
    group: "After playback",
    footerPriority: 15,
    docs: { tier: "surface", order: 510 },
  },
  {
    id: "post-search",
    chord: { input: "s" },
    label: "Search for something else",
    hintLabel: "search",
    scope: "postPlayback",
    group: "After playback",
    docs: { tier: "surface", order: 520 },
  },
  {
    id: "post-history",
    chord: { input: "h" },
    label: "Open history",
    scope: "postPlayback",
    group: "After playback",
  },
  {
    id: "post-watchlist",
    chord: { input: "w" },
    label: "Open your watchlist",
    scope: "postPlayback",
    group: "After playback",
  },
  {
    id: "post-fallback",
    chord: { input: "F", shift: true },
    label: "Try the next source",
    hintLabel: "fallback",
    scope: "postPlayback",
    group: "After playback",
    docs: { tier: "surface", order: 530 },
  },
  {
    id: "post-source",
    chord: { input: "o" },
    label: "Choose source",
    hintLabel: "source",
    scope: "postPlayback",
    group: "After playback",
    docs: { tier: "surface", order: 540 },
  },
  {
    id: "post-diagnostics",
    chord: { input: "d" },
    label: "Open diagnostics",
    hintLabel: "diagnostics",
    scope: "postPlayback",
    group: "After playback",
  },
  {
    id: "post-episode",
    chord: { input: "e" },
    label: "Choose episode",
    hintLabel: "episodes",
    scope: "postPlayback",
    group: "After playback",
    docs: { tier: "surface", order: 550 },
  },
  {
    id: "post-title-control-menu",
    chord: { input: "m" },
    label: "Everything you can do with this title",
    hintLabel: "menu",
    scope: "postPlayback",
    group: "After playback",
    footerPriority: 12,
    docs: { tier: "surface", order: 560 },
  },
  {
    id: "post-play-recommendation",
    chord: { input: "1" },
    display: "1 2 3",
    label: "Play a recommended title now",
    scope: "postPlayback",
    group: "After playback",
    helpOnly: true,
  },

  // ── Your lists: history, Up Next, playlists, saved, downloads, notifications ──
  //
  // One set for all of them. Letters always type, so a key that acts on a row
  // is never a letter and nothing has to be learned twice.
  {
    id: "lists-open",
    chord: { named: "return" },
    label: "Do the first thing: play, resume or open",
    scope: "lists",
    group: "Your lists",
  },
  {
    id: "lists-actions",
    chord: { named: "rightArrow" },
    display: "→ or Space",
    label: "Everything else you can do with it",
    scope: "lists",
    group: "Your lists",
  },
  {
    id: "lists-tab",
    chord: { named: "tab" },
    display: "Tab, Shift+Tab",
    label: "Next / previous list",
    scope: "lists",
    group: "Your lists",
  },
  {
    id: "lists-reorder",
    chord: { named: "upArrow", shift: true },
    display: "Shift+↑ ↓",
    label: "Move it, in Up Next and playlists",
    scope: "lists",
    group: "Your lists",
  },
  {
    id: "lists-remove",
    chord: { named: "delete" },
    display: "Del",
    label: "Remove it",
    scope: "lists",
    group: "Your lists",
  },
  {
    id: "lists-undo",
    chord: { input: "z", ctrl: true },
    label: "Undo",
    scope: "lists",
    group: "Your lists",
  },
  // ── Stats ──
  //
  // Three independent axes live on this surface: the view tabs, the range, and
  // the media type. Tab/Shift+Tab belong to the tab strip that is visibly on screen —
  // they used to drive range and type respectively, which put forward/back of
  // one cycle on two unrelated filters. The filters take mnemonic letters, each
  // with a shift-reverse, so no axis is forward-only.
  {
    id: "stats-tab",
    chord: { named: "tab" },
    display: "Tab, Shift+Tab",
    label: "Next or previous page",
    hintLabel: "tabs",
    scope: "stats",
    group: "Stats",
    footerPriority: 10,
    docs: { tier: "surface", order: 600 },
  },
  {
    id: "stats-range",
    chord: { input: "r" },
    display: "R, Shift+R",
    label: "All time, last 7 days or last 30 days",
    hintLabel: "range",
    scope: "stats",
    group: "Stats",
    footerPriority: 15,
    docs: { tier: "surface", order: 610 },
  },
  {
    id: "stats-type",
    chord: { named: "leftArrow" },
    display: "←→",
    label: "Everything, anime, series, films or YouTube",
    hintLabel: "type",
    scope: "stats",
    group: "Stats",
    footerPriority: 20,
    docs: { tier: "surface", order: 620 },
  },
  {
    id: "stats-range-jump",
    chord: { input: "1" },
    display: "1-3",
    label: "Jump straight to a range",
    hintLabel: "jump",
    scope: "stats",
    group: "Stats",
    footerPriority: 25,
  },
  {
    id: "stats-share",
    chord: { input: "s" },
    label: "Copy a shareable summary",
    hintLabel: "share",
    scope: "stats",
    group: "Stats",
    footerPriority: 30,
  },
  {
    id: "stats-export",
    chord: { input: "e" },
    label: "Export stats to a file",
    hintLabel: "export",
    scope: "stats",
    group: "Stats",
    footerPriority: 35,
  },
  {
    id: "stats-back",
    chord: { input: "q" },
    label: "Back",
    hintLabel: "back",
    scope: "stats",
    group: "Stats",
    footerPriority: 40,
  },

  // ── Loading — playback bootstrap surface ──
  {
    id: "loading-title-control-menu",
    chord: { input: "m" },
    label: "Everything you can do with this title",
    hintLabel: "menu",
    scope: "loading",
    group: "While loading",
    footerPriority: 12,
  },
  {
    id: "loading-settings",
    chord: { input: "g" },
    label: "Open settings",
    hintLabel: "settings",
    scope: "loading",
    group: "While loading",
    footerPriority: 40,
  },
  {
    id: "loading-history",
    chord: { input: "h" },
    label: "Open history",
    hintLabel: "history",
    scope: "loading",
    group: "While loading",
    footerPriority: 42,
  },
];

/** Human-readable chord in words, as the key caps spell it: Ctrl+Shift+S. */
export function formatChord(chord: KeyChord): string {
  const modifiers: string[] = [];
  if (chord.ctrl) modifiers.push("Ctrl+");
  if (chord.shift) modifiers.push("Shift+");
  const base = chord.named
    ? (NAMED_LABELS[chord.named] ?? chord.named)
    : formatPrintable(chord.input ?? "", modifiers.length > 0 || chord.meta === true);
  const core = [...modifiers, base].join("");
  return chord.meta ? `Alt+${core}` : core;
}

function formatPrintable(input: string, hasModifier: boolean): string {
  if (hasModifier && /^[a-z]$/.test(input)) return input.toUpperCase();
  return input;
}

/** Rendered key label for a binding — its display override, else its formatted chord. */
export function bindingKeys(binding: KeyBinding): string {
  return binding.display ?? formatChord(binding.chord);
}

/**
 * Deliberately reduced public shortcut list for docs codegen.
 * Sorted by explicit docs.order; only non-helpOnly opted-in bindings.
 */
export function publicShortcutMetadata(): readonly PublicShortcutMetadata[] {
  return KEYBINDINGS.flatMap((binding) => {
    const docs = binding.docs;
    if (!docs) return [];
    return [
      {
        id: binding.id,
        scope: binding.scope,
        group: binding.group,
        keys: bindingKeys(binding),
        label: binding.label,
        tier: docs.tier,
        order: docs.order,
      },
    ];
  }).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

function matchChord(chord: KeyChord, input: string, key: LineEditorKey): boolean {
  if (chord.ctrl ? key.ctrl !== true : key.ctrl === true) return false;
  if (chord.meta ? key.meta !== true : key.meta === true) return false;
  if (chord.shift ? key.shift !== true : false) return false;
  if (chord.named) return key[chord.named] === true;
  return chord.input !== undefined && input === chord.input;
}

function globalBindings(): readonly KeyBinding[] {
  return KEYBINDINGS.filter((binding) => binding.scope === "global");
}

function scopedBindings(scope: KeyScope): readonly KeyBinding[] {
  return KEYBINDINGS.filter((binding) => binding.scope === scope);
}

/**
 * Bindings visible on a surface: scope-specific first, then global, with a scope
 * binding overriding a global one that shares the same chord (so a surface can
 * re-purpose a key without offering it twice).
 */
export function bindingsForScope(scope: KeyScope): readonly KeyBinding[] {
  if (scope === "global") return globalBindings();
  const scoped = scopedBindings(scope);
  const taken = new Set(scoped.map((binding) => bindingKeys(binding)));
  const inherited = globalBindings().filter((binding) => !taken.has(bindingKeys(binding)));
  return [...scoped, ...inherited];
}

/**
 * First live (non-helpOnly) binding whose chord matches the input on this surface,
 * or null. Documentation-only entries are skipped — those keys are matched by the
 * layer that actually owns them (line editor, list controller, mpv).
 */
export function matchBinding(
  scope: KeyScope,
  input: string,
  key: LineEditorKey,
): KeyBinding | null {
  for (const binding of bindingsForScope(scope)) {
    if (binding.helpOnly) continue;
    if (matchChord(binding.chord, input, key)) return binding;
  }
  return null;
}

/** Rendered footer key for a binding — preserves display overrides such as `J / K`. */
export function footerKeyFromBinding(binding: KeyBinding): string {
  if (binding.display) return binding.display;
  if (binding.chord.named === "return") return "enter";
  if (binding.chord.named === "escape") return "esc";
  return formatChord(binding.chord);
}

/** Footer hints for a surface, ordered by priority, optionally capped. */
export function footerHints(scope: KeyScope, max?: number): readonly KeyHint[] {
  const hints = bindingsForScope(scope)
    .filter((binding) => binding.footerPriority !== undefined && !binding.helpOnly)
    .sort((a, b) => (a.footerPriority ?? 0) - (b.footerPriority ?? 0))
    .map((binding) => ({ keys: bindingKeys(binding), label: binding.hintLabel ?? binding.label }));
  return max === undefined ? hints : hints.slice(0, max);
}

/** Group a set of bindings into help sections, preserving first-seen group order. */
function groupHelpSections(bindings: readonly KeyBinding[]): readonly HelpSection[] {
  const order: string[] = [];
  const byGroup = new Map<string, KeyHint[]>();
  for (const binding of bindings) {
    if (!byGroup.has(binding.group)) {
      byGroup.set(binding.group, []);
      order.push(binding.group);
    }
    byGroup.get(binding.group)?.push({ keys: bindingKeys(binding), label: binding.label });
  }
  return order.map((group) => ({ group, items: byGroup.get(group) ?? [] }));
}

/** All bindings grouped by their help group, in registry order, for the `?` overlay. */
export function helpSections(): readonly HelpSection[] {
  return groupHelpSections(KEYBINDINGS);
}

/**
 * Context-aware help: only the chords that apply on `scope` (its own plus the
 * inherited globals via {@link bindingsForScope}), grouped for the `?` overlay.
 * Drops irrelevant surfaces so the overlay reads as "what can I do here" rather
 * than the whole registry. `helpOnly` entries are kept — they document keys
 * owned by another layer (line editor / list / mpv) that are still live here.
 */
export function helpSectionsForScope(scope: KeyScope): readonly HelpSection[] {
  return groupHelpSections(bindingsForScope(scope));
}
