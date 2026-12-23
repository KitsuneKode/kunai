// What every list needs from the screen that holds it

import type { SessionUndoService } from "@/services/session-undo/session-undo-service";
import React from "react";

import type { RowCommand } from "../stage/browse-row-command";

/** How the palette reaches the row in focus. */
export type RowCommandTarget = {
  readonly can: (command: RowCommand) => boolean;
  readonly run: (command: RowCommand) => void;
};

export type ListHost = {
  readonly online: boolean;
  /** The palette is up: it owns the keys and takes the place of the list. */
  readonly commandMode: boolean;
  readonly palettePanel: React.ReactNode;
  readonly undo: Pick<SessionUndoService, "hasLiveUndo" | "undoLatest"> | undefined;
  readonly rowCommands: { current: RowCommandTarget | null };
  /** Where someone was, kept while the screen stays open so a picker over it can come and go. */
  readonly recall: (key: string) => string | undefined;
  readonly remember: (key: string, value: string) => void;
  readonly onClose: () => void;
  readonly onHelp: () => void;
};

const ListHostContext = React.createContext<ListHost | null>(null);

export const ListHostProvider = ListHostContext.Provider;

export function useListHost(): ListHost {
  const host = React.useContext(ListHostContext);
  if (!host) throw new Error("A list needs a ListHostProvider around it");
  return host;
}

/** State that survives a picker opening over the list. */
export function useRemembered<K extends string>(
  key: string,
  values: readonly K[],
  initial: K,
): readonly [K, (next: string) => void] {
  const { recall, remember } = useListHost();
  const [value, setValue] = React.useState<K>(() => {
    const kept = recall(key);
    return values.find((known) => known === kept) ?? initial;
  });
  const change = React.useCallback(
    (next: string) => {
      const known = values.find((candidate) => candidate === next);
      if (known === undefined) return;
      remember(key, known);
      setValue(known);
    },
    [key, remember, values],
  );
  return [value, change];
}
