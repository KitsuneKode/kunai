// The undo strip: "added to queue · Ctrl+Z undo", or how the undo went
//
// The journal notifies on record and undo. Expiry is time-based, so every peek
// also schedules the repaint that hides the line at `expiresAt`.

import type { SessionUndoService } from "@/services/session-undo/session-undo-service";
import { useEffect, useState } from "react";

import { plainTimerAllowed } from "../plain-mode";
import type { ShellStatusTone } from "../types";

export type SessionUndoLine = { readonly text: string; readonly tone: ShellStatusTone };

export function useSessionUndoLine(
  sessionUndo: Pick<SessionUndoService, "peekStrip" | "subscribe"> | undefined,
): SessionUndoLine | null {
  const [line, setLine] = useState<SessionUndoLine | null>(null);
  useEffect(() => {
    if (!sessionUndo) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      const strip = sessionUndo.peekStrip(Date.now());
      setLine(strip ? { text: strip.text, tone: strip.tone } : null);
      if (strip && plainTimerAllowed("functional")) {
        timer = setTimeout(refresh, Math.max(0, strip.expiresAt - Date.now()));
      }
    };
    refresh();
    const unsubscribe = sessionUndo.subscribe(refresh);
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [sessionUndo]);
  return line;
}
