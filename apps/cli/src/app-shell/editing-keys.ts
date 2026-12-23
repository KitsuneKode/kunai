import type { KeyBinding } from "./keybinding-types";

/** Handled by the line editor; documented here, not matched. */
export const EDITING_KEYBINDINGS: readonly KeyBinding[] = [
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
];
