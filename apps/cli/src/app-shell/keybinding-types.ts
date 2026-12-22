import type { LineEditorKey } from "@/app-shell/line-editor";
import type { AppCommandId } from "@/domain/session/command-registry";

export type KeyScope =
  | "global"
  | "editing"
  | "browse"
  | "search"
  | "loading"
  | "library"
  | "player"
  | "postPlayback"
  | "queue"
  | "history"
  | "notifications"
  | "stats";

export type KeyChord = {
  /** Printable trigger character, e.g. "/", "?", "n". Omit for pure named keys. */
  readonly input?: string;
  /** Named key from LineEditorKey, e.g. "escape", "return", "upArrow". */
  readonly named?: keyof LineEditorKey;
  readonly ctrl?: boolean;
  readonly shift?: boolean;
  readonly meta?: boolean;
};

/**
 * Deliberately reduced public shortcut row for generated docs / README core lists.
 * Only bindings that opt in via {@link KeyBinding.docs} appear here.
 */
export interface PublicShortcutMetadata {
  readonly id: string;
  readonly scope: KeyScope;
  readonly group: string;
  readonly keys: string;
  readonly label: string;
  readonly tier: "core" | "surface";
  readonly order: number;
}

export type KeyBinding = {
  readonly id: string;
  readonly chord: KeyChord;
  /** Intent label shown in help + footer (e.g. "Back", "Next episode"). */
  readonly label: string;
  /** Compact copy for dense hint rows, e.g. "next" instead of "Next episode". */
  readonly hintLabel?: string;
  readonly scope: KeyScope;
  /** Group heading for the `?` help overlay. */
  readonly group: string;
  /** Lower = more prominent in the footer hint row. Omit to keep out of the footer. */
  readonly footerPriority?: number;
  /** Override the rendered key label for composite hints, e.g. "↑↓", "Shift+Enter". */
  readonly display?: string;
  /**
   * Documentation-only entry: shown in help but never matched as live input here
   * (handled by another layer — the line editor, the list controller, or mpv).
   */
  readonly helpOnly?: boolean;
  /** Optional slash-command id for palette / footer / help parity. */
  readonly commandId?: AppCommandId;
  /**
   * Opt-in public docs inclusion. Omit to keep the binding out of generated
   * shortcut tables / README core lists. Must not be set on helpOnly bindings.
   */
  readonly docs?: {
    readonly tier: "core" | "surface";
    readonly order: number;
  };
};

export type KeyHint = {
  readonly keys: string;
  readonly label: string;
};

export type HelpSection = {
  readonly group: string;
  readonly items: readonly KeyHint[];
};
