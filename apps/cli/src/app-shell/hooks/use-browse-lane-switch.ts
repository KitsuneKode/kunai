import type { ResolvedAppCommand } from "@/app-shell/commands";
import type { BrowseLaneCarry, BrowseNotice, ShellAction } from "@/app-shell/types";
import type { ShellMode } from "@/domain/types";
import { useCallback, useEffect, useRef, useState } from "react";

import { LANES } from "../stage/stage-browse-keys";

export type BrowseLaneSwitchResult = {
  readonly mode: ShellMode;
  readonly provider: string;
  readonly placeholder: string;
  readonly commands: readonly ResolvedAppCommand[];
  readonly query: string;
  readonly searchOnOpen: boolean;
  readonly notice?: BrowseNotice;
};

export type BrowseLaneSwitcher = (
  targetMode: ShellMode,
  carry?: BrowseLaneCarry,
) => BrowseLaneSwitchResult;

const LANE_SWITCH_DEBOUNCE_MS = 60;

export function nextBrowseLane(current: ShellMode, delta: 1 | -1): ShellMode {
  const index = LANES.findIndex((lane) => lane.id === current);
  const safe = index >= 0 ? index : 0;
  return LANES[(safe + delta + LANES.length) % LANES.length]?.id ?? "series";
}

export function useBrowseLaneSwitch(input: {
  readonly initialMode: ShellMode;
  readonly initialProvider: string;
  readonly initialPlaceholder: string;
  readonly initialCommands: readonly ResolvedAppCommand[];
  readonly onSwitchLane?: BrowseLaneSwitcher;
  readonly onResolve: (action: ShellAction, value?: never, carry?: BrowseLaneCarry) => void;
  readonly getCarry: () => BrowseLaneCarry | undefined;
  readonly onApplyLane: (next: BrowseLaneSwitchResult) => void;
  readonly onBeginPendingSearch: (query: string) => void;
  readonly onRunSearch: (query: string) => Promise<void>;
}) {
  const {
    initialMode,
    initialProvider,
    initialPlaceholder,
    initialCommands,
    onSwitchLane,
    onResolve,
    getCarry,
    onApplyLane,
    onBeginPendingSearch,
    onRunSearch,
  } = input;

  const [mode, setMode] = useState<ShellMode>(initialMode);
  const [provider, setProvider] = useState(initialProvider);
  const [placeholder, setPlaceholder] = useState(initialPlaceholder);
  const [commands, setCommands] = useState<readonly ResolvedAppCommand[]>(initialCommands);

  const modeRef = useRef<ShellMode>(initialMode);
  const burstCarryRef = useRef<BrowseLaneCarry | undefined>(undefined);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callbacksRef = useRef({
    onSwitchLane,
    onResolve,
    getCarry,
    onApplyLane,
    onBeginPendingSearch,
    onRunSearch,
  });
  callbacksRef.current = {
    onSwitchLane,
    onResolve,
    getCarry,
    onApplyLane,
    onBeginPendingSearch,
    onRunSearch,
  };

  const cancelPendingLaneSearch = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    burstCarryRef.current = undefined;
  }, []);

  useEffect(() => cancelPendingLaneSearch, [cancelPendingLaneSearch]);

  const switchToLane = useCallback((target: ShellMode | 1 | -1) => {
    const {
      onSwitchLane: switcher,
      onResolve: resolve,
      getCarry: readCarry,
      onApplyLane: applyLane,
      onBeginPendingSearch: beginPending,
      onRunSearch: runSearch,
    } = callbacksRef.current;

    if (!switcher) {
      const carry = readCarry();
      if (target === 1) resolve("toggle-mode", undefined, carry);
      else if (target === -1) resolve("toggle-mode-reverse", undefined, carry);
      else if (target !== modeRef.current) resolve(`${target}-mode`, undefined, carry);
      return;
    }

    const nextMode =
      target === 1 || target === -1 ? nextBrowseLane(modeRef.current, target) : target;
    if (nextMode === modeRef.current) return;

    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    } else {
      burstCarryRef.current = readCarry();
    }

    modeRef.current = nextMode;
    const next = switcher(nextMode, burstCarryRef.current);
    setMode(next.mode);
    setProvider(next.provider);
    setPlaceholder(next.placeholder);
    setCommands(next.commands);
    applyLane(next);

    if (next.searchOnOpen) {
      beginPending(next.query);
      const queryToRun = next.query;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        burstCarryRef.current = undefined;
        void callbacksRef.current.onRunSearch(queryToRun);
      }, LANE_SWITCH_DEBOUNCE_MS);
    } else {
      burstCarryRef.current = undefined;
      void runSearch;
    }
  }, []);

  return {
    mode,
    provider,
    placeholder,
    commands,
    switchToLane,
    cancelPendingLaneSearch,
  };
}
