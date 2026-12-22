/**
 * Whether Kanna is up, and the little she remembers between visits.
 *
 * Both live in this browser only. When storage is blocked the choice still
 * holds until the page is closed.
 */
import { parseKannaMemory, type KannaMemory } from "@kunai/design/kanna";

const BED_KEY = "kunai.kanna.bed";
/** What the previous version stored when she was dismissed. It meant the same. */
const OLD_KEY = "kunai.roamer.dismissed";
const MEMORY_KEY = "kunai.kanna";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type Bedtime = {
  readonly inBed: () => boolean;
  readonly set: (inBed: boolean) => void;
  readonly subscribe: (listener: () => void) => () => void;
};

function attempt<T>(work: () => T, otherwise: T): T {
  try {
    return work();
  } catch {
    return otherwise;
  }
}

export function createBedtime(storage: () => Store): Bedtime {
  const listeners = new Set<() => void>();
  let chosen: boolean | null = null;
  const stored = () =>
    attempt(() => storage().getItem(BED_KEY) === "1" || storage().getItem(OLD_KEY) === "1", false);
  return {
    inBed: () => chosen ?? stored(),
    set(inBed) {
      chosen = inBed;
      attempt(() => {
        storage().removeItem(OLD_KEY);
        if (inBed) storage().setItem(BED_KEY, "1");
        else storage().removeItem(BED_KEY);
      }, undefined);
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const bedtime = createBedtime(() => window.localStorage);

export function recall(storage: Store): KannaMemory | undefined {
  return attempt(() => parseKannaMemory(storage.getItem(MEMORY_KEY) ?? "null"), undefined);
}

export function remember(storage: Store, memory: KannaMemory): void {
  attempt(() => storage.setItem(MEMORY_KEY, JSON.stringify(memory)), undefined);
}
