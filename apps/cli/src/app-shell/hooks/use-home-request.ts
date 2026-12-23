import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import { clearHomeRequest, isHomeRequested, subscribeHomeRequest } from "../go-home";

/** Runs `show` once per Ctrl+G, and once on mount when it was pressed before. */
export function useHomeRequest(show: () => void): void {
  const requested = useSyncExternalStore(subscribeHomeRequest, isHomeRequested, () => false);
  const onRequest = useEffectEvent(show);
  useEffect(() => {
    if (!requested) return;
    clearHomeRequest();
    onRequest();
  }, [requested]);
}
