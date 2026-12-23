// One number that moves when a list has to read again

import type { Container } from "@/container";
import { useCallback, useEffect, useState } from "react";

/** Undo can bring back rows from anywhere, so every list listens for it. */
export function useListReload(
  container: Pick<Container, "sessionUndo">,
): readonly [number, () => void] {
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((current) => current + 1), []);
  useEffect(() => container.sessionUndo?.subscribe(reload), [container, reload]);
  return [version, reload];
}
