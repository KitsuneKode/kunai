import { Box, measureElement, type DOMElement } from "ink";
import { useRef, useState, type ReactNode } from "react";

import { useMouseRegion } from "./MouseRegions";
import type { MouseEvent } from "./terminal-mouse";

/**
 * Something with a length: point at it to read a place, click or drag to
 * choose one. Places are 0 to 1, so the caller never sees a column.
 */
export function MouseRail({
  id,
  active,
  onPick,
  render,
}: {
  readonly id: string;
  readonly active: boolean;
  /** Once, when the button comes up. */
  readonly onPick: (share: number) => void;
  readonly render: (pointed: number | null) => ReactNode;
}) {
  const ref = useRef<DOMElement | null>(null);
  const [pointed, setPointed] = useState<number | null>(null);
  const held = useRef<number | null>(null);

  const shareAt = (event: MouseEvent): number => {
    const { x, width } = ref.current ? measureElement(ref.current) : { x: 0, width: 1 };
    return Math.max(0, Math.min(1, (event.x - 1 - x) / Math.max(1, width - 1)));
  };

  useMouseRegion(
    ref,
    id,
    {
      onClick: (event) => onPick(shareAt(event)),
      onPoint: (event) => setPointed(shareAt(event)),
      onDrag: (_over, event) => {
        held.current = shareAt(event);
        setPointed(held.current);
      },
      onDragEnd: () => {
        if (held.current !== null) onPick(held.current);
        held.current = null;
        setPointed(null);
      },
      onInteractionChange: (state) => {
        if (state === "idle" && held.current === null) setPointed(null);
      },
    },
    { active },
  );
  return (
    <Box ref={ref} flexDirection="column" flexShrink={0}>
      {render(active ? pointed : null)}
    </Box>
  );
}
