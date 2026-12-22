import { debugImage } from "@/image/debug";

import type { KittyOverlayImage } from "./poster-types";

export type SixelRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type SixelOverlay = {
  readonly rect: SixelRect;
  readonly sixel: string;
  readonly kitty?: KittyOverlayImage;
  /** Repaint after any Ink frame that may have rewritten this blank slot. */
  readonly repaintAfterInkRender?: boolean;
  /**
   * Mount that owns this registration. Two mounts can share one overlay id
   * (slotted rails across surfaces); an unmount must only release its own
   * registration, never a survivor's.
   */
  readonly owner?: string | number;
  /**
   * Where the reserved pane is now. A sibling above it can grow or leave
   * without re-rendering the pane, so its own effect never hears about the move.
   */
  readonly measure?: () => SixelRect | null;
};

const ESC = "\x1b";
const SAVE_CURSOR = `${ESC}7`;
const RESTORE_CURSOR = `${ESC}8`;
const SHOW_CURSOR = `${ESC}[?25h`;
const HIDE_CURSOR = `${ESC}[?25l`;
const RESET_ATTRIBUTES = `${ESC}[0m`;
const conPtySettleCell = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));

const runtime = {
  isWindows: (): boolean => process.platform === "win32",
  write: (text: string): void => {
    process.stdout.write(text);
  },
  schedule: (flush: () => void): void => {
    setTimeout(flush, 0);
  },
  settleConPty: (): void => {
    // Yazi sleeps while holding its exclusive TTY lock. `Bun.sleep()` would
    // yield JavaScript here, letting Ink write a frame between cursor movement
    // and sixel bytes. Block for this one millisecond to preserve that lock.
    Atomics.wait(conPtySettleCell, 0, 0, 1);
  },
};

function sameRect(a: SixelRect, b: SixelRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function sameOverlay(a: SixelOverlay | undefined, b: SixelOverlay): boolean {
  return (
    a !== undefined &&
    a.sixel === b.sixel &&
    (a.repaintAfterInkRender ?? true) === (b.repaintAfterInkRender ?? true) &&
    (a.owner ?? null) === (b.owner ?? null) &&
    sameRect(a.rect, b.rect)
  );
}

function moveTo(rect: Pick<SixelRect, "x" | "y">): string {
  // ANSI coordinates are 1-based; Ink's measured layout is 0-based.
  return `${ESC}[${rect.y + 1};${rect.x + 1}H`;
}

/**
 * Owns sixel overlays that live above Ink's text frame.
 *
 * Ink is responsible for reserving every registered rectangle with blank cells;
 * this manager paints changed pixels after an Ink commit. Removed and moved
 * panes are already cleared by that commit; erasing them again afterward would
 * overwrite the new Ink frame. Same-rectangle image replacement is the one
 * case that still needs an atomic clear before the new pixels.
 */
export class SixelOverlayManager {
  private readonly desired = new Map<string, SixelOverlay>();
  private readonly shown = new Map<string, SixelOverlay>();
  /** Slots whose owning Ink component committed and may have cleared pixels. */
  private readonly dirty = new Set<string>();
  private flushQueued = false;
  private flushing = false;
  private redrawRequested = false;

  register(id: string, overlay: SixelOverlay): void {
    const previous = this.desired.get(id);
    if (sameOverlay(previous, overlay)) return;
    this.desired.set(id, overlay);
    this.scheduleFlush();
  }

  /**
   * Register from the measured pane's post-commit effect. Even when its pixels
   * and rectangle are unchanged, that specific Ink render may have cleared the
   * reserved cells. Repaint the slot without clearing it first. Unrelated Ink
   * commits never call this method because the memoized pane does not rerender.
   */
  commit(id: string, overlay: SixelOverlay): void {
    this.desired.set(id, overlay);
    this.dirty.add(id);
    this.scheduleFlush();
  }

  unregister(id: string, owner?: string | number): void {
    if (owner !== undefined) {
      // A stale mount unmounting must not release a survivor's registration
      // under the same slotted id — only the current owner may release.
      const current = this.desired.get(id) ?? this.shown.get(id);
      if (current?.owner !== undefined && current.owner !== owner) return;
    }
    if (!this.desired.delete(id)) return;
    this.dirty.delete(id);
    this.scheduleFlush();
  }

  /**
   * Called from Ink's onRender hook. Component registration already runs after
   * the commit and schedules a paint when pixels or geometry changed. Repainting
   * every unchanged overlay here made one-second playback stats blink the
   * poster continuously on ConPTY.
   */
  afterInkRender(): void {
    for (const [id, registered] of this.desired) {
      const rect = registered.measure?.();
      const moved = rect && rect.width > 0 && rect.height > 0 && !sameRect(rect, registered.rect);
      const overlay = moved ? { ...registered, rect } : registered;
      if (moved) this.desired.set(id, overlay);
      if (overlay.repaintAfterInkRender !== false) {
        this.dirty.add(id);
        this.scheduleFlush();
        continue;
      }
      if (!sameOverlay(this.shown.get(id), overlay)) {
        this.scheduleFlush();
      }
    }
    for (const id of this.shown.keys()) {
      if (!this.desired.has(id)) {
        this.scheduleFlush();
        return;
      }
    }
  }

  clear(): void {
    this.desired.clear();
    this.dirty.clear();
    this.scheduleFlush();
  }

  /** Discard overlay state on shell exit and free any owned Kitty data. */
  discard(): void {
    try {
      for (const overlay of this.shown.values()) {
        if (overlay.kitty) this.deleteKittyOverlay(overlay.kitty, true);
      }
    } catch (error) {
      debugImage(`Kitty overlay cleanup failed: ${String(error)}`);
    } finally {
      this.desired.clear();
      this.shown.clear();
      this.dirty.clear();
      this.redrawRequested = false;
    }
  }

  private deleteKittyOverlay(image: KittyOverlayImage, free: boolean): void {
    runtime.write(`\x1b_Ga=d,d=${free ? "I" : "i"},i=${image.imageId},q=2;\x1b\\`);
  }

  private scheduleFlush(): void {
    if (this.flushQueued) return;
    this.flushQueued = true;
    runtime.schedule(() => {
      this.flushQueued = false;
      this.flush();
    });
  }

  private writeAt(rect: SixelRect, content: string): void {
    const move = moveTo(rect);
    if (runtime.isWindows()) {
      // ConPTY can lose one of these moves. This is Yazi's deliberately
      // redundant Windows workaround, including its tiny settling delay.
      runtime.write(
        `${SAVE_CURSOR}${move}${SHOW_CURSOR}${move}${SHOW_CURSOR}${move}${SHOW_CURSOR}`,
      );
      runtime.settleConPty();
      runtime.write(`${content}${HIDE_CURSOR}${RESTORE_CURSOR}`);
      return;
    }
    runtime.write(`${SAVE_CURSOR}${move}${content}${RESTORE_CURSOR}`);
  }

  /**
   * Build one cursor-locked erase payload for a whole rectangle. In particular,
   * do not acquire the ConPTY workaround once per row: that left the terminal
   * visibly blanking a poster from top to bottom before its replacement arrived.
   */
  private eraseContent(rect: SixelRect): string {
    const line = `${RESET_ATTRIBUTES}${" ".repeat(rect.width)}`;
    const output: string[] = [];
    for (let row = 0; row < rect.height; row++) {
      if (row > 0) output.push(moveTo({ x: rect.x, y: rect.y + row }));
      output.push(line);
    }
    output.push(RESET_ATTRIBUTES);
    return output.join("");
  }

  private flush(): void {
    if (this.flushing) {
      this.redrawRequested = true;
      return;
    }
    this.flushing = true;
    try {
      // Effects run after Ink committed the frame that removed or moved the
      // reserved pane. Ink has therefore already cleared the old cells. A late
      // explicit erase here would punch holes through the newly rendered UI.
      // A replaced Kitty image goes only after its successor is on screen: a
      // full-size upload takes long enough that deleting first showed a gap.
      const replaced: KittyOverlayImage[] = [];
      for (const [id, shown] of this.shown) {
        const next = this.desired.get(id);
        if (shown.kitty) {
          if (shown.kitty.imageId !== next?.kitty?.imageId) {
            if (next?.kitty && sameRect(shown.rect, next.rect)) replaced.push(shown.kitty);
            else this.deleteKittyOverlay(shown.kitty, true);
            this.shown.delete(id);
          } else if (next && !sameRect(shown.rect, next.rect)) {
            this.deleteKittyOverlay(shown.kitty, false);
          }
        } else if (!next || !sameRect(shown.rect, next.rect)) {
          this.shown.delete(id);
        }
      }
      for (const [id, overlay] of this.desired) {
        const shown = this.shown.get(id);
        const changed =
          !shown || shown.sixel !== overlay.sixel || !sameRect(shown.rect, overlay.rect);
        if (changed || this.dirty.has(id)) {
          const transmission = shown?.kitty ? "" : (overlay.kitty?.transmission ?? "");
          let content = transmission + overlay.sixel;
          // Sixel's transparent background mode does not clear pixels that the
          // replacement leaves untouched. Clear and paint in one cursor lock so
          // a previous title cannot flash through or ghost around the new one.
          if (shown && !shown.kitty && shown.sixel !== overlay.sixel) {
            content = `${this.eraseContent(overlay.rect)}${moveTo(overlay.rect)}${content}`;
          }
          this.writeAt(overlay.rect, content);
        }
        this.shown.set(id, overlay);
        this.dirty.delete(id);
      }
      for (const image of replaced) this.deleteKittyOverlay(image, true);
    } catch (error) {
      debugImage(`sixel overlay failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.flushing = false;
      if (this.redrawRequested) {
        this.redrawRequested = false;
        this.scheduleFlush();
      }
    }
  }
}

export const sixelOverlayManager = new SixelOverlayManager();

export const __testing = { runtime, moveTo, sameRect, sameOverlay };
