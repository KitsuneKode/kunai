// The mouse on a list of results: point at a row, then click it to play
//
// Only the pointer's own last row counts as chosen. A row the keyboard moved to
// takes one click to point at and a second to play, so a stray click never plays.

import { useEffect, useRef } from "react";

export function useResultPointer<T>(input: {
  readonly active: boolean;
  readonly listFocused: boolean;
  readonly selectedIndex: number;
  readonly valueAt: (index: number) => T | undefined;
  readonly onPoint: (index: number) => void;
  readonly onPlay: (value: T) => void;
  /** The first click only pointed, which is worth explaining once. */
  readonly onPointedByClick?: () => void;
}) {
  const { active, listFocused, selectedIndex, valueAt, onPoint, onPlay, onPointedByClick } = input;
  const pointed = useRef<{ readonly index: number; readonly value: T } | null>(null);
  const forget = () => {
    pointed.current = null;
  };
  useEffect(() => {
    const last = pointed.current;
    if (
      !active ||
      !listFocused ||
      last?.index !== selectedIndex ||
      last.value !== valueAt(selectedIndex)
    )
      pointed.current = null;
  });
  const point = (index: number) => {
    const value = valueAt(index);
    if (value === undefined) return;
    pointed.current = { index, value };
    onPoint(index);
  };
  return {
    forget,
    point,
    hover: (index: number) => {
      if (index !== selectedIndex || !listFocused) point(index);
    },
    click: (index: number) => {
      const value = valueAt(index);
      if (value === undefined) return;
      const last = pointed.current;
      if (listFocused && last?.index === index && last.value === value) {
        forget();
        onPlay(value);
        return;
      }
      point(index);
      onPointedByClick?.();
    },
  };
}
