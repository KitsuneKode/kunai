/* oxlint-disable typescript/no-non-null-assertion -- every index is computed from the size of the buffer it reads */
// Two ways to put a frame on a terminal
//
// Kitty and Ghostty on this computer take pixels, placed under the letters.
// Every other colour terminal gets the same frame as half blocks, two pixels to
// a cell, and only the cells that changed are written.

import type { CellPixels } from "@/image/cell-size";
import { buildKittyRasterTransmission } from "@/image/kitty-transport";

import type { Rgb } from "../stage/stage-scrim";
import type { Raster, WordsSide } from "./light";
import { WORDS_SHARE } from "./light";

export type Size = { readonly width: number; readonly height: number };

export type OpeningScreen = {
  /** What to draw while something moves, and what to draw once it has stopped. */
  readonly moving: Size;
  readonly still: Size;
  /** `settled`: nothing follows this one, so it has to be exact. */
  readonly show: (frame: Raster, settled?: boolean) => Promise<void>;
  /** Leave the words' part of the screen alone from now on. */
  readonly makeRoom: (side: WordsSide) => void;
  /** Letters were written; put back anything they rubbed out. */
  readonly again: () => void;
  readonly close: () => void;
};

type Host = {
  readonly columns: number;
  readonly rows: number;
  readonly write: (text: string) => void;
};

const BEGIN = "\x1b[?2026h\x1b7";
const FINISH = "\x1b8\x1b[?2026l";
/** Under every cell that paints its own background. */
const BEHIND_TEXT = -1_073_741_825;
/** Wide enough to look smooth in motion, small enough to draw thirty times a second. */
const MOVING_WIDTH = 640;
const STILL_WIDTH = 1280;

export function pixelScreen(
  host: Host & {
    readonly cell: CellPixels;
    readonly allocateId: () => number;
    readonly transmit?: typeof buildKittyRasterTransmission;
  },
): OpeningScreen {
  const { columns, rows, cell, write } = host;
  const transmit = host.transmit ?? buildKittyRasterTransmission;
  const full = { width: columns * cell.width, height: rows * cell.height };
  const fitted = (widest: number): Size => {
    const scale = Math.min(1, widest / full.width);
    return { width: Math.round(full.width * scale), height: Math.round(full.height * scale) };
  };
  // Two ids taking turns: the new frame is up before the old one goes.
  const ids = [host.allocateId(), host.allocateId()] as const;
  let turn: 0 | 1 = 0;
  let shown = false;
  let closed = false;
  const place = (id: number) =>
    `\x1b[1;1H\x1b_Ga=p,i=${id},p=1,q=2,C=1,c=${columns},r=${rows},z=${BEHIND_TEXT};\x1b\\`;
  const drop = (id: number) => `\x1b_Ga=d,d=I,i=${id},q=2;\x1b\\`;

  return {
    moving: fitted(MOVING_WIDTH),
    still: fitted(STILL_WIDTH),
    async show(frame) {
      const id = ids[turn];
      const upload = await transmit(frame, id);
      if (closed) return;
      const old = shown ? drop(ids[turn === 0 ? 1 : 0]) : "";
      write(`${BEGIN}${upload}${place(id)}${old}${FINISH}`);
      turn = turn === 0 ? 1 : 0;
      shown = true;
    },
    makeRoom() {},
    again() {},
    close() {
      if (closed) return;
      closed = true;
      write(ids.map(drop).join(""));
    },
  };
}

/** A step this small cannot be seen, and skipping it saves most of a dark scene. */
const UNSEEN = 5;

export function blockScreen(host: Host & { readonly ground: () => Rgb }): OpeningScreen {
  const { columns, rows, write } = host;
  const size = { width: columns, height: rows * 2 };
  const cells = columns * rows;
  /** Top and bottom colour of each cell as last written. */
  const written = new Uint8Array(cells * 6);
  const known = new Uint8Array(cells);
  let latest: Uint8Array | null = null;
  let left = 0;
  let bottom = rows;
  let closed = false;

  const paint = (rgb: Uint8Array, unseen: number): void => {
    const out: string[] = [];
    const across = columns * 3;
    let front = "";
    let back = "";
    for (let row = 0; row < bottom; row += 1) {
      let pen = -1;
      for (let column = left; column < columns; column += 1) {
        const cell = row * columns + column;
        const top = row * 2 * across + column * 3;
        const under = top + across;
        const was = cell * 6;
        if (known[cell]) {
          let most = 0;
          for (let c = 0; c < 3; c += 1) {
            most = Math.max(
              most,
              Math.abs(rgb[top + c]! - written[was + c]!),
              Math.abs(rgb[under + c]! - written[was + 3 + c]!),
            );
          }
          if (most < unseen) continue;
        }
        known[cell] = 1;
        for (let c = 0; c < 3; c += 1) {
          written[was + c] = rgb[top + c]!;
          written[was + 3 + c] = rgb[under + c]!;
        }
        if (pen !== column) out.push(`\x1b[${row + 1};${column + 1}H`);
        pen = column + 1;
        const upper = `${rgb[top]};${rgb[top + 1]};${rgb[top + 2]}`;
        const lower = `${rgb[under]};${rgb[under + 1]};${rgb[under + 2]}`;
        if (lower !== back) out.push(`\x1b[48;2;${lower}m`);
        back = lower;
        if (upper === lower) {
          out.push(" ");
          continue;
        }
        if (upper !== front) out.push(`\x1b[38;2;${upper}m`);
        front = upper;
        out.push("▀");
      }
    }
    if (out.length > 0) write(`${BEGIN}${out.join("")}\x1b[0m${FINISH}`);
  };

  return {
    moving: size,
    still: size,
    show(frame, settled = false) {
      if (closed) return Promise.resolve();
      latest = frame.rgb.slice();
      paint(latest, settled ? 1 : UNSEEN);
      return Promise.resolve();
    },
    makeRoom(side) {
      if (side === "left") left = Math.floor(columns * WORDS_SHARE.left);
      else bottom = Math.floor(rows * (1 - WORDS_SHARE.below));
    },
    again() {
      if (closed || !latest) return;
      known.fill(0);
      paint(latest, 1);
    },
    close() {
      if (closed) return;
      closed = true;
      // Ink still believes these cells are empty, so they have to be.
      const blank = `\x1b[48;2;${host.ground().join(";")}m\x1b[${columns}X`;
      const lines = Array.from({ length: rows }, (_, row) => `\x1b[${row + 1};1H${blank}`);
      write(`${BEGIN}${lines.join("")}\x1b[0m${FINISH}`);
    },
  };
}
