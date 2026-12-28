import type { Category, SavedFilter } from "@/domain/search/categories";
import type { ShellMode } from "@/domain/types";
import type { SessionUndoService } from "@/services/session-undo/session-undo-service";
import { useSyncExternalStore } from "react";

import { mountRootContent } from "../root-content-state";
import { CategoriesShell } from "./CategoriesShell";

export type SavedFiltersPort = {
  readonly list: () => readonly SavedFilter[];
  readonly subscribe: (listener: () => void) => () => void;
  readonly remove: (id: string) => { readonly removed: SavedFilter; readonly index: number } | null;
  readonly restore: (entry: SavedFilter, index: number) => void;
};

export type CategoriesShellOutcome =
  | { readonly kind: "open"; readonly category: Category }
  | { readonly kind: "cancelled" };

function CategoriesHost({
  initialMode,
  store,
  sessionUndo,
  onOpenCategory,
  onCancel,
}: {
  readonly initialMode: ShellMode;
  readonly store: SavedFiltersPort;
  readonly sessionUndo?: Pick<SessionUndoService, "recordInverse" | "hasLiveUndo" | "undoLatest">;
  readonly onOpenCategory: (category: Category) => void;
  readonly onCancel: () => void;
}) {
  const savedFilters = useSyncExternalStore(store.subscribe, store.list, store.list);

  return (
    <CategoriesShell
      initialMode={initialMode}
      savedFilters={savedFilters}
      onOpenCategory={onOpenCategory}
      onRemoveSavedFilter={(id) => {
        const result = store.remove(id);
        if (!result) return null;
        sessionUndo?.recordInverse({
          label: `Removed "${result.removed.name}"`,
          undoNoun: "remove filter",
          revert: () => {
            store.restore(result.removed, result.index);
            return { kind: "reverted" };
          },
        });
        return result;
      }}
      onRestoreSavedFilter={(entry, index) => store.restore(entry, index)}
      onUndo={() => {
        if (!sessionUndo?.hasLiveUndo()) return false;
        sessionUndo.undoLatest();
        return true;
      }}
      onCancel={onCancel}
    />
  );
}

export function openCategoriesShell({
  initialMode,
  store,
  sessionUndo,
}: {
  readonly initialMode: ShellMode;
  readonly store: SavedFiltersPort;
  readonly sessionUndo?: Pick<SessionUndoService, "recordInverse" | "hasLiveUndo" | "undoLatest">;
}): Promise<CategoriesShellOutcome> {
  return mountRootContent<CategoriesShellOutcome>({
    kind: "picker",
    renderContent: (finish) => (
      <CategoriesHost
        initialMode={initialMode}
        store={store}
        sessionUndo={sessionUndo}
        onOpenCategory={(category) => finish({ kind: "open", category })}
        onCancel={() => finish({ kind: "cancelled" })}
      />
    ),
    fallbackValue: { kind: "cancelled" },
  }).result;
}
