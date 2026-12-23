import type { ResolvedAppCommand } from "@/app-shell/commands";
import type { ShellAction } from "@/app-shell/types";
import type { LocalTitleEntry } from "@/domain/palette/local-title-index";

/** Context passed into `openListShell` / `chooseFromListShell` for command-palette integration in pickers. */
export type ListShellActionContext = {
  readonly commands: readonly ResolvedAppCommand[];
  readonly onAction: (
    action: ShellAction,
  ) => Promise<"handled" | "quit" | "unhandled"> | "handled" | "quit" | "unhandled";
  /**
   * Local title source consulted ONCE when the palette opens — a cheap
   * synchronous read over an already-built index, never a query per keystroke.
   * Omit to keep the palette command-only on this surface.
   */
  readonly localTitles?: () => readonly LocalTitleEntry[];
  /** Enter landed on a JUMP TO title row. */
  readonly onTitlePick?: (entry: LocalTitleEntry) => void;
  readonly taskLabel?: string;
  readonly footerMode?: "detailed" | "minimal";
};

export type ListShellFilterPreference = "auto" | "always" | "never";

type ShellOptionFields<T> = {
  readonly value: T;
  readonly label: string;
  /** Compact-mode accelerator. Digits 1-9 also select rows positionally. */
  readonly shortcut?: string;
  readonly detail?: string;
  readonly previewImageUrl?: string;
  /** Colours this choice would bring, shown at the end of its row. */
  readonly chips?: readonly string[];
  /**
   * Unavailable right now. Still selectable -- picking one surfaces the reason
   * in `detail` -- but rendered so availability is legible before the pick
   * rather than only after it.
   */
  readonly disabled?: boolean;
  /** Imperative footer verb while armed (for example "remove" or "delete"). */
  readonly confirmVerb?: string;
};

/**
 * A destructive row must carry a stable id. Labels are not identities, so a
 * missing id is a compile error instead of a silent refusal to arm.
 */
export type ShellOption<T> =
  | (ShellOptionFields<T> & {
      readonly destructive?: false;
      /** Stable row identity. Labels are the fallback only for ordinary rows. */
      readonly id?: string;
    })
  | (ShellOptionFields<T> & {
      readonly destructive: true;
      readonly id: string;
    });
