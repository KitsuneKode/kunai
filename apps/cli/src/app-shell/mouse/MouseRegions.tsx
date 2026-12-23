// =============================================================================
// MouseRegions.tsx — the hit-test registry and the React seam.
//
// Components wrap content in a ref'd <Box> and call `useMouseRegion` with the
// handlers they want. After each commit the hook measures the node with Ink's
// `measureElement` (absolute layout coords — we render no <Static>, so layout
// coords are terminal coords) and upserts the region. The dispatcher resolves
// a terminal coordinate to the most recently registered region containing it —
// overlays mount after their underlays, so insertion order gives correct
// z-ordering for free.
// =============================================================================

import { Box, Text, measureElement, type DOMElement } from "ink";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";

import { useRootContentSuspended } from "../RootContentSuspension";
import { palette } from "../shell-theme";
import type { MouseEvent } from "./terminal-mouse";

export type MouseRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type MouseInteraction = "idle" | "hover" | "pressed";

export type MouseRegionHandlers = {
  readonly onInteractionChange?: (state: MouseInteraction) => void;
  /** Left click = press + release inside the same region. */
  readonly onClick?: (event: MouseEvent) => void;
  readonly onWheel?: (direction: "up" | "down", event: MouseEvent) => void;
  readonly onRightClick?: (event: MouseEvent) => void;
  /**
   * Left button held here and moved. `over` is the region under the pointer.
   * The region keeps the drag until release, wherever the pointer goes, and a
   * press that became a drag is never also a click.
   */
  readonly onDrag?: (over: string | null, event: MouseEvent) => void;
  /** The pointer moved here with nothing held. */
  readonly onPoint?: (event: MouseEvent) => void;
  /** The held button came up, or the dragged region left the screen. */
  readonly onDragEnd?: () => void;
};

type MouseRegion = {
  readonly id: string;
  readonly rect: MouseRect;
  readonly handlers: MouseRegionHandlers;
  /** Monotonic — later registrations win overlapping hits. */
  readonly order: number;
};

export class MouseDispatcher {
  /** Presses keys as if typed (the session wires its stdin facade here). */
  pressKey: ((keys: string) => void) | null = null;
  /** Kanna hears the pointer first. True when a click was on her. */
  companion: ((event: MouseEvent) => boolean) | null = null;
  private regions = new Map<string, MouseRegion>();
  private orderCounter = 0;
  /** Press target held until release decides click vs miss. */
  private pendingPress: { regionId: string; button: MouseEvent["button"] } | null = null;

  private hoveredId: string | null = null;
  /** Region that owns the pointer until the held button comes up. */
  private draggingId: string | null = null;

  private endDrag(): boolean {
    const id = this.draggingId;
    this.draggingId = null;
    if (!id) return false;
    this.regions.get(id)?.handlers.onDragEnd?.();
    return true;
  }

  private cancelPress(): void {
    const id = this.pendingPress?.regionId;
    this.pendingPress = null;
    if (id) this.regions.get(id)?.handlers.onInteractionChange?.("idle");
  }

  private hover(id: string | null): void {
    if (id === this.hoveredId) return;
    if (this.hoveredId) this.regions.get(this.hoveredId)?.handlers.onInteractionChange?.("idle");
    this.hoveredId = id;
    if (id) this.regions.get(id)?.handlers.onInteractionChange?.("hover");
  }

  register(id: string, rect: MouseRect, handlers: MouseRegionHandlers): void {
    const previous = this.regions.get(id);
    if (
      previous &&
      this.pendingPress?.regionId === id &&
      (previous.rect.x !== rect.x ||
        previous.rect.y !== rect.y ||
        previous.rect.width !== rect.width ||
        previous.rect.height !== rect.height)
    ) {
      this.cancelPress();
    }
    this.orderCounter += 1;
    this.regions.set(id, { id, rect, handlers, order: this.orderCounter });
  }

  unregister(id: string): void {
    if (this.pendingPress?.regionId === id) this.cancelPress();
    if (this.hoveredId === id) this.hover(null);
    if (this.draggingId === id) this.endDrag();
    this.regions.delete(id);
  }

  clear(): void {
    this.companion = null;
    this.endDrag();
    this.cancelPress();
    this.hover(null);
    this.regions.clear();
  }

  get size(): number {
    return this.regions.size;
  }

  /** Snapshot of live regions — tests and debug surfaces read this. */
  debugRegions(): readonly { id: string; rect: MouseRect }[] {
    return [...this.regions.values()].map(({ id, rect }) => ({ id, rect }));
  }

  private hit(event: MouseEvent): MouseRegion | null {
    let best: MouseRegion | null = null;
    for (const region of this.regions.values()) {
      // Match only regions that can actually handle this event kind so a scroll
      // container never swallows clicks/hover on its rows, and clickable rows
      // never swallow wheel scrolling on their enclosing scroll container.
      if (
        (event.kind === "press" || event.kind === "release") &&
        !region.handlers.onClick &&
        !region.handlers.onRightClick
      ) {
        continue;
      }
      if (event.kind === "wheel" && !region.handlers.onWheel) {
        continue;
      }
      if (
        event.kind === "drag" &&
        !region.handlers.onClick &&
        !region.handlers.onInteractionChange
      ) {
        continue;
      }
      const { rect } = region;
      if (
        event.x < rect.x ||
        event.y < rect.y ||
        event.x >= rect.x + rect.width ||
        event.y >= rect.y + rect.height
      ) {
        continue;
      }
      if (!best || region.order > best.order) best = region;
    }
    return best;
  }

  dispatch(event: MouseEvent): boolean {
    if (this.companion?.(event)) return true;
    const region = this.hit(event);

    if (event.kind === "press") {
      this.endDrag();
      this.cancelPress();
      this.hover(null);
      this.pendingPress =
        region?.handlers.onClick || region?.handlers.onRightClick
          ? { regionId: region.id, button: event.button }
          : null;
      if (event.button === "left" && this.pendingPress)
        region?.handlers.onInteractionChange?.("pressed");
      return region !== null;
    }

    if (event.kind === "release") {
      if (this.endDrag()) return true;
      const pending = this.pendingPress;
      this.cancelPress();
      if (!pending || !region || region.id !== pending.regionId || pending.button !== event.button)
        return region !== null;
      const clickEvent: MouseEvent = { ...event, kind: "press" };
      if (event.button === "right") region.handlers.onRightClick?.(clickEvent);
      else if (event.button === "left") region.handlers.onClick?.(clickEvent);
      return true;
    }

    if (event.kind === "wheel") {
      const direction = event.button === "wheel-up" ? "up" : "down";
      if (!region?.handlers.onWheel) return false;
      region.handlers.onWheel(direction, event);
      return true;
    }

    if (event.kind === "drag") {
      const held = event.button === "left" ? (this.pendingPress?.regionId ?? null) : null;
      if (held && this.regions.get(held)?.handlers.onDrag) this.draggingId = held;
      // Motion with no button means the release happened outside the terminal.
      if (event.button !== "left") this.endDrag();
      this.cancelPress();
      if (this.draggingId) {
        this.regions.get(this.draggingId)?.handlers.onDrag?.(region?.id ?? null, event);
        return true;
      }
      // No-button motion selects a preview target without activating it.
      this.hover(event.button === "none" && region?.handlers.onClick ? region.id : null);
      if (event.button === "none") region?.handlers.onPoint?.(event);
      return region !== null;
    }

    return region !== null;
  }
}

// ---------------------------------------------------------------------------
// React seam
// ---------------------------------------------------------------------------

export const MouseDispatchContext = createContext<MouseDispatcher | null>(null);

/**
 * Press keys as if typed, or null when there is no mouse session. Resolved at
 * click time, so a press wired after the first render still works.
 */
export function usePressKey(): ((keys: string) => void) | null {
  const dispatcher = useContext(MouseDispatchContext);
  return dispatcher ? (keys) => dispatcher.pressKey?.(keys) : null;
}

/** Test/debug seam: swap the dispatcher a tree dispatches into. */
export function MouseDispatchProvider(props: {
  /** Null without a mouse: every target is then plain text. */
  readonly dispatcher: MouseDispatcher | null;
  readonly children: ReactElement | readonly ReactElement[];
}) {
  return (
    <MouseDispatchContext.Provider value={props.dispatcher}>
      {props.children}
    </MouseDispatchContext.Provider>
  );
}

type InkBoxRef = DOMElement;

/**
 * Register the element `ref` lands on as a mouse region. Re-measures after
 * every commit — layout shifts (list growth, overlay open, resize) re-register
 * at the new rect, so hit-testing always matches what is on screen.
 */
export function useMouseRegion(
  ref: { current: InkBoxRef | null },
  id: string,
  handlers: MouseRegionHandlers,
  options: { readonly active?: boolean } = {},
): void {
  const dispatcher = useContext(MouseDispatchContext);
  const suspended = useRootContentSuspended();
  const active = options.active !== false && !suspended;

  // Keep a press through unrelated commits (e.g. a poster completing). Only
  // losing ownership, moving the target, or unmounting invalidates the click.
  // `active` is a trigger, not an input: turning a target off must unregister it.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- deliberate re-run trigger
  useLayoutEffect(() => () => dispatcher?.unregister(id), [dispatcher, id, active]);

  useLayoutEffect(() => {
    if (!active || !dispatcher) return;
    const node = ref.current;
    const layout = node ? measureElement(node) : { x: 0, y: 0, width: 0, height: 0 };
    if (layout.width <= 0 || layout.height <= 0) {
      dispatcher.unregister(id);
      return;
    }
    // measureElement is 0-based layout space; SGR mouse coords are 1-based
    // terminal cells. We render no <Static>, so the live region starts at
    // terminal (1,1) — a single +1 shift maps one space onto the other.
    dispatcher.register(
      id,
      { x: layout.x + 1, y: layout.y + 1, width: layout.width, height: layout.height },
      handlers,
    );
  });
}

/**
 * Declarative region wrapper: `<MouseTarget id="…" onClick={…}><Row/></…>`.
 * The wrapping Box is transparent (no padding/border) so layout is unchanged;
 * it exists to hold the ref the hook measures.
 */
export function MouseTarget(props: {
  readonly id: string;
  readonly onClick?: (event: MouseEvent) => void;
  readonly onWheel?: (direction: "up" | "down", event: MouseEvent) => void;
  readonly onRightClick?: (event: MouseEvent) => void;
  readonly onDrag?: MouseRegionHandlers["onDrag"];
  readonly onDragEnd?: MouseRegionHandlers["onDragEnd"];
  readonly active?: boolean;
  readonly feedback?: boolean;
  /** Tint the target under the pointer. Unlike `feedback` it takes no column. */
  readonly lift?: boolean;
  /** Focus/preview only; hover must never activate a command. */
  readonly onHover?: () => void;
  readonly flexShrink?: number;
  readonly flexGrow?: number;
  /**
   * Layout of the wrapping Box. "column" makes a list row render exactly as
   * it did unwrapped: a fixed-width row inside a row-direction Box would
   * shrink to the Box instead.
   */
  readonly flexDirection?: "row" | "column";
  /** Draws the content itself, once per state. Use instead of `children`. */
  readonly render?: (state: MouseInteraction) => ReactNode;
  readonly children?: ReactNode;
}) {
  const ref = useRef<InkBoxRef | null>(null);
  const [interaction, setInteraction] = useState<MouseInteraction>("idle");
  const drawsState = props.feedback || props.lift || props.render !== undefined;
  const shown = drawsState && props.active !== false ? interaction : "idle";
  useMouseRegion(
    ref,
    props.id,
    {
      onClick: props.onClick,
      onWheel: props.onWheel,
      onRightClick: props.onRightClick,
      onDrag: props.onDrag,
      onDragEnd: props.onDragEnd,
      onInteractionChange:
        drawsState || props.onHover
          ? (state) => {
              if (drawsState) setInteraction(state);
              if (state === "hover") props.onHover?.();
            }
          : undefined,
    },
    { active: props.active },
  );
  return (
    <Box
      ref={ref}
      flexShrink={props.flexShrink}
      flexGrow={props.flexGrow}
      flexDirection={props.flexDirection}
      backgroundColor={
        shown === "idle" || !(props.feedback || props.lift)
          ? undefined
          : shown === "pressed"
            ? palette.accentFill
            : palette.surfaceElevated
      }
    >
      {props.feedback ? (
        <Text color={palette.accent}>
          {shown === "pressed" ? "▾" : shown === "hover" ? "›" : " "}
        </Text>
      ) : null}
      {props.render ? props.render(shown) : props.children}
    </Box>
  );
}
