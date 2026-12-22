import { useCallback, useEffect, useRef, useState } from "react";

import { armDecorativeTimer } from "../plain-mode";
import { sanitizeTerminalText } from "../shell-text";

const FLASH_MS = 2500;

/** One line that says what a key just did; plain mode leaves it up instead of clearing it. */
export function useFlashMessage(): readonly [string | null, (message: string) => void] {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback((next: string) => {
    setMessage(sanitizeTerminalText(next));
    if (timer.current) clearTimeout(timer.current);
    armDecorativeTimer(timer, () => setMessage(null), FLASH_MS);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return [message, flash];
}
