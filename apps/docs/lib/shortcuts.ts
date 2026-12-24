import { KINDS, type Kind } from "./demo/titles";

/** What a key on its own does on this site. */
export type Shortcut =
  | { readonly does: "search" | "help" | "copy" | "kanna" }
  | { readonly does: "kind"; readonly kind: Kind };

type Press = {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly defaultPrevented: boolean;
  readonly repeat: boolean;
  /** True when the focus is somewhere a letter means a letter, or the demo has the keyboard. */
  readonly typing: boolean;
};

/** The shortcut a key press asks for, or null when it belongs to someone else. */
export function shortcutFor(press: Press): Shortcut | null {
  if (press.typing || press.defaultPrevented || press.repeat) return null;
  if (press.ctrlKey || press.metaKey || press.altKey) return null;
  switch (press.key) {
    case "/":
      return { does: "search" };
    case "?":
      return { does: "help" };
    case "c":
    case "C":
      return { does: "copy" };
    case "k":
    case "K":
      return { does: "kanna" };
    default: {
      const kind = /^[1-4]$/.test(press.key) ? KINDS[Number(press.key) - 1] : undefined;
      return kind ? { does: "kind", kind } : null;
    }
  }
}

/** Where a letter is only a letter. */
export const TAKES_KEYS =
  "input,textarea,select,[contenteditable='true'],[role='textbox'],[role='combobox'],[role='dialog'],dialog,.term";
