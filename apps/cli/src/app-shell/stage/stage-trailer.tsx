// The trailer inside the details page
//
// A box of empty cells holds the place; the pictures go under it. Only Kitty and
// Ghostty on this computer can do that. Everywhere else Trailer opens the
// player window, as it does when the setting says so.

import { getTerminalCellPixels } from "@/image/cell-size";
import { canUseFileTransmission } from "@/image/kitty-transport";
import { Box, measureElement, Text, type DOMElement } from "ink";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { allocKittyImageId } from "../poster-renderer";
import { palette } from "../shell-theme";
import { supportsStageBackdrop } from "./stage-backdrop";

type Frame = { readonly memory: string; readonly width: number; readonly height: number };

type RunningTrailer = {
  readonly toggleMute: () => void;
  readonly togglePause: () => void;
  readonly stop: () => Promise<void>;
};

/** Starts one trailer, or says it cannot play in the page. */
export type OpenInlineTrailer = (request: {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly onFrame: (frame: Frame) => void;
  readonly onEnd: (played: boolean) => void;
}) => RunningTrailer | null;

type Size = { readonly cols: number; readonly rows: number };

const WIDEST_PX = 640;
const SMALLEST: Size = { cols: 32, rows: 9 };
/** Under the letters, over the backdrop. */
const LAYER = -1;
const BEGIN = "\x1b[?2026h\x1b7";
const FINISH = "\x1b8\x1b[?2026l";

/** The largest 16:9 box that fits, or null when it would be too small to watch. */
export function trailerBox(
  width: number,
  rows: number,
  cell: { readonly width: number; readonly height: number },
): Size | null {
  const rowsFor = (cols: number) => Math.round((cols * cell.width * 9) / 16 / cell.height);
  let cols = Math.min(width, 96);
  while (cols >= SMALLEST.cols && rowsFor(cols) > rows) cols -= 1;
  const fitted = { cols, rows: rowsFor(cols) };
  return cols < SMALLEST.cols || fitted.rows < SMALLEST.rows ? null : fitted;
}

export function drawTrailerFrame(
  frame: Frame,
  at: { readonly x: number; readonly y: number },
  size: Size,
  id: number,
  previous: number | null,
): string {
  const picture = `\x1b_Ga=T,f=24,t=s,s=${frame.width},v=${frame.height},i=${id},p=1,q=2,C=1,c=${size.cols},r=${size.rows},z=${LAYER};${frame.memory}\x1b\\`;
  const old = previous === null ? "" : dropPicture(previous);
  return `${BEGIN}\x1b[${at.y + 1};${at.x + 1}H${picture}${old}${FINISH}`;
}

const dropPicture = (id: number) => `\x1b_Ga=d,d=I,i=${id},q=2;\x1b\\`;

export type TrailerControl = {
  readonly on: boolean;
  /** Null while nothing plays in the page. */
  readonly view: ((width: number, rows: number) => React.ReactNode) | null;
  /** Plays, or stops what plays. */
  readonly toggle: (url: string) => void;
  readonly stop: () => void;
  /** True when the key was for the trailer. */
  readonly key: (input: string, escape: boolean) => boolean;
};

export function useTrailer({
  open,
  openWindow,
  active,
}: {
  readonly open: OpenInlineTrailer | undefined;
  readonly openWindow: ((url: string) => void) | undefined;
  readonly active: boolean;
}): TrailerControl {
  const [url, setUrl] = useState<string | null>(null);
  const running = useRef<RunningTrailer | null>(null);
  const stop = useCallback(() => setUrl(null), []);
  useEffect(() => {
    if (!active) setUrl(null);
  }, [active]);
  const leave = useCallback(
    (target: string) => {
      setUrl(null);
      openWindow?.(target);
    },
    [openWindow],
  );
  const inPage = open !== undefined && supportsStageBackdrop() && canUseFileTransmission();
  return {
    on: url !== null,
    view:
      url && open
        ? (width, rows) => (
            <Trailer
              key={url}
              url={url}
              width={width}
              rows={rows}
              open={open}
              running={running}
              onDone={stop}
              onCannot={leave}
            />
          )
        : null,
    toggle(target) {
      if (url !== null) stop();
      else if (inPage && getTerminalCellPixels() !== null) setUrl(target);
      else openWindow?.(target);
    },
    stop,
    key(input, escape) {
      if (url === null) return false;
      if (escape) stop();
      else if (input === "m") running.current?.toggleMute();
      else if (input === " ") running.current?.togglePause();
      else return false;
      return true;
    },
  };
}

function Trailer({
  url,
  width,
  rows,
  open,
  running,
  onDone,
  onCannot,
}: {
  readonly url: string;
  readonly width: number;
  readonly rows: number;
  readonly open: OpenInlineTrailer;
  readonly running: React.RefObject<RunningTrailer | null>;
  readonly onDone: () => void;
  /** Not here: too small, or the video did not start. */
  readonly onCannot: (url: string) => void;
}) {
  const box = useRef<DOMElement>(null);
  const place = useRef({ x: 0, y: 0 });
  const [started, setStarted] = useState(false);
  const cell = getTerminalCellPixels();
  const size = cell ? trailerBox(width, rows, cell) : null;
  const cols = size?.cols ?? 0;
  const high = size?.rows ?? 0;
  const across = cell ? Math.min(WIDEST_PX, cols * cell.width) : 0;

  // Words above can wrap differently at any time, and the picture follows them.
  useLayoutEffect(() => {
    if (box.current) place.current = measureElement(box.current);
  });

  useEffect(() => {
    if (cols === 0) {
      onCannot(url);
      return undefined;
    }
    // Two ids taking turns: the new picture is up before the old one goes.
    const ids = [allocKittyImageId(true), allocKittyImageId(true)] as const;
    let turn: 0 | 1 = 0;
    let shown: number | null = null;
    let left = false;
    const trailer = open({
      url,
      width: across - (across % 2),
      height: Math.round((across * 9) / 16 / 2) * 2,
      onFrame(frame) {
        if (left) return;
        const id = ids[turn];
        process.stdout.write(
          drawTrailerFrame(frame, place.current, { cols, rows: high }, id, shown),
        );
        if (shown === null) setStarted(true);
        shown = id;
        turn = turn === 0 ? 1 : 0;
      },
      onEnd(played) {
        if (left) return;
        if (played) onDone();
        else onCannot(url);
      },
    });
    running.current = trailer;
    if (!trailer) onCannot(url);
    return () => {
      left = true;
      running.current = null;
      process.stdout.write(ids.map(dropPicture).join(""));
      void trailer?.stop();
    };
  }, [url, cols, high, across, open, running, onDone, onCannot]);

  return (
    <Box ref={box} width={cols} height={high} flexShrink={0}>
      {started ? null : <Text color={palette.textDim}>Loading the trailer…</Text>}
    </Box>
  );
}
