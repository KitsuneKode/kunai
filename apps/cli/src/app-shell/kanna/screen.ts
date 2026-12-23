// Where on this screen there is room for a fox.
//
// Ink already knows where every word, border and panel is, so nothing on any
// screen has to make room for her or tell her about itself. This walks the tree
// it has just drawn, marks the cells that hold something, and finds the edges
// with clear air above them. It only reads.

import type { CellPixels } from "@/image/cell-size";
import type { KannaLedge } from "@kunai/design/kanna";
import type { DOMElement } from "ink";

import { titleScaleOf } from "../stage/stage-title";

type Node = DOMElement["childNodes"][number];
type Clip = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

export type ScreenCells = {
  readonly columns: number;
  readonly rows: number;
  /** One byte a cell, row by row: 1 where something is drawn. */
  readonly taken: Uint8Array;
  /** The row or poster the person has selected, in cells. */
  readonly selected: { readonly column: number; readonly row: number } | null;
};

/** The bar down the left of a selected row, and the line under a selected poster. */
const SELECTED_ROW = /^\s*▌/u;
const SELECTED_POSTER = /^\s*━{3,}\s*$/u;
/** Words this close together are one thing to stand on, and leave no room between. */
const RUN_OF_WORDS = /\S+(?:\s{1,3}\S+)*/gu;

function textOf(node: Node): string {
  if (node.nodeName === "#text") return node.nodeValue;
  if (node.isHidden) return "";
  return node.childNodes.map(textOf).join("");
}

export function readScreen(root: DOMElement, columns: number, rows: number): ScreenCells {
  const taken = new Uint8Array(columns * rows);
  let selected: ScreenCells["selected"] = null;
  let ground: unknown;

  const fill = (left: number, top: number, right: number, bottom: number, clip: Clip, as = 1) => {
    const from = Math.max(left, clip.left);
    const to = Math.min(right, clip.right);
    if (from >= to) return;
    for (let row = Math.max(top, clip.top); row < Math.min(bottom, clip.bottom); row++) {
      taken.fill(as, row * columns + from, row * columns + to);
    }
  };

  const readText = (node: DOMElement, x: number, y: number, width: number, clip: Clip) => {
    const height = node.yogaNode?.getComputedHeight() ?? 0;
    const lines = Bun.stripANSI(textOf(node)).split("\n");
    const wraps = lines.some((line) => Bun.stringWidth(line) > width);
    if (wraps) {
      fill(x, y, x + width, y + height, clip);
      return;
    }
    for (const [index, line] of lines.entries()) {
      for (const run of line.matchAll(RUN_OF_WORDS)) {
        const left = x + Bun.stringWidth(line.slice(0, run.index));
        fill(left, y + index, left + Bun.stringWidth(run[0]), y + index + 1, clip);
      }
      const row = y + index;
      if (row < clip.top || row >= clip.bottom) continue;
      if (SELECTED_ROW.test(line)) {
        selected = { column: x + Bun.stringWidth(line), row };
        // She may sit on the row someone is choosing, never in front of it.
        fill(x, row, x + Math.max(width, Bun.stringWidth(line)), row + 1, clip);
      } else if (SELECTED_POSTER.test(line)) {
        selected = { column: x + Math.round(Bun.stringWidth(line) / 2), row };
      }
    }
  };

  const visit = (node: Node, dx: number, dy: number, clip: Clip): void => {
    if (node.nodeName === "#text" || node.isHidden) return;
    const { yogaNode, style } = node;
    if (!yogaNode) return;
    const x = Math.round(dx + yogaNode.getComputedLeft());
    const y = Math.round(dy + yogaNode.getComputedTop());
    const width = Math.round(yogaNode.getComputedWidth());
    const height = Math.round(yogaNode.getComputedHeight());
    if (node.nodeName === "ink-text") {
      readText(node, x, y, width, clip);
      return;
    }

    let inside = clip;
    if (node.nodeName === "ink-box") {
      const scale = titleScaleOf(node);
      if (scale > 1) {
        const letters = Bun.stringWidth(Bun.stripANSI(textOf(node))) * scale;
        fill(x, y, x + letters, y + scale, clip);
        return;
      }
      const { backgroundColor } = style;
      if (backgroundColor) {
        // The first ground is the screen itself. The same colour again is a
        // sheet laid over what was there; any other colour is a panel.
        ground ??= backgroundColor;
        fill(x, y, x + width, y + height, clip, backgroundColor === ground ? 0 : 1);
      }
      if (style.borderStyle) {
        fill(x, y, x + width, y + 1, clip);
        fill(x, y + height - 1, x + width, y + height, clip);
        fill(x, y, x + 1, y + height, clip);
        fill(x + width - 1, y, x + width, y + height, clip);
      }
      const hideX = (style.overflowX ?? style.overflow) === "hidden";
      const hideY = (style.overflowY ?? style.overflow) === "hidden";
      if (hideX || hideY) {
        inside = {
          left: hideX ? Math.max(clip.left, x) : clip.left,
          right: hideX ? Math.min(clip.right, x + width) : clip.right,
          top: hideY ? Math.max(clip.top, y) : clip.top,
          bottom: hideY ? Math.min(clip.bottom, y + height) : clip.bottom,
        };
      }
    }
    const { contentOffsetX = 0, contentOffsetY = 0 } = style;
    for (const child of node.childNodes)
      visit(child, x - contentOffsetX, y - contentOffsetY, inside);
  };

  visit(root, 0, 0, { left: 0, top: 0, right: columns, bottom: rows });
  return { columns, rows, taken, selected };
}

/** How much of her square she fills with her nose to the ground, her longest pose. */
const BODY_WIDTH = 0.9;
const BODY_HEIGHT = 0.78;
/** She turns and naps in her own space, so a stretch has to be longer than her. */
const SHORTEST = 1.8;
/** A gap this wide in what is under her is still one edge. */
const BRIDGE = 6;

/**
 * Every edge she could stand on: the top of a run of words, a rule or a panel,
 * and the bottom of the screen beside whatever is written there.
 */
export function screenLedges(
  screen: ScreenCells,
  cell: CellPixels,
  size: number,
): readonly KannaLedge[] {
  const { columns, rows, taken } = screen;
  const clear = Math.ceil((size * BODY_HEIGHT) / cell.height);
  const shortest = Math.ceil((size * SHORTEST) / cell.width);
  const inset = (size * BODY_WIDTH) / 2;

  /** How many clear rows there are above and including this one, column by column. */
  const air = new Uint16Array(columns);
  const ledges: KannaLedge[] = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      air[column] = taken[row * columns + column] ? 0 : (air[column] ?? 0) + 1;
    }
    const bottom = row + 1 >= rows;
    let from = -1;
    let held = -1;
    let part = 0;
    const close = (to: number) => {
      if (from >= 0 && to - from >= shortest) {
        ledges.push({
          id: `${row}.${part++}`,
          left: from * cell.width + inset,
          right: to * cell.width - inset,
          y: (row + 1) * cell.height,
        });
      }
      from = -1;
    };
    for (let column = 0; column <= columns; column++) {
      const open = column < columns && (air[column] ?? 0) >= clear;
      const under = bottom || (column < columns && taken[(row + 1) * columns + column] === 1);
      if (!open) {
        if (from >= 0) close(held + 1);
        continue;
      }
      if (under) {
        if (from < 0) from = column;
        held = column;
      } else if (from >= 0 && column - held > BRIDGE) close(held + 1);
    }
  }
  return ledges;
}
