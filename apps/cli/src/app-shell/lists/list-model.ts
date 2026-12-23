// What a list of your things is made of, and where its window sits
//
// History, Up Next, playlists, saved titles, downloads and notifications are
// the same list with different rows. A row is built only when it is on screen,
// so a list of five thousand costs the same per key as a list of five.

import type { StageArtworkSubject } from "../stage/use-stage-artwork";

export type ListTint = "anime" | "series" | "movie" | "video";

/** New is blue, done is mint, the other two need a look. */
export type ListTone = "new" | "done" | "warn" | "danger";

export type ListRow = {
  readonly title: string;
  /** Which one of the title: "S1 E5". */
  readonly part?: string;
  /** Right edge of the first line. */
  readonly end?: string;
  readonly kind?: { readonly label: string; readonly tint: ListTint };
  readonly facts?: string;
  readonly tone?: ListTone;
  /** 0 to 1: drawn as a bar at the right edge of the second line. */
  readonly progress?: number;
  /** Finished or past: steps back so the rest stands out. */
  readonly quiet?: boolean;
  readonly art?: StageArtworkSubject;
  /** Full sentences for the panel beside the list. */
  readonly about?: readonly string[];
};

export type ListAction = {
  readonly id: string;
  readonly label: string;
  readonly run: () => void | Promise<void>;
  /** Asked once more before it runs. Only for what cannot be undone. */
  readonly confirm?: string;
  /** Set by the list: a blank line above it, where there is room. */
  readonly apart?: boolean;
  /** Opens the row's other actions instead of doing something by itself. */
  readonly opensMenu?: boolean;
};

/** Delete runs the action with this id, so the key means one thing everywhere. */
export const REMOVE_ACTION = "remove";

/** First row to draw so that `selected` is in view, moving as little as possible. */
export function listWindow(input: {
  readonly count: number;
  readonly selected: number;
  /** Where the window started last time. */
  readonly first: number;
  readonly budget: number;
  /** Lines a row takes; `leading` when it is the first one drawn. */
  readonly heightOf: (index: number, leading: boolean) => number;
}): { readonly first: number; readonly last: number } {
  const { count, budget, heightOf } = input;
  if (count === 0) return { first: 0, last: -1 };
  const selected = Math.max(0, Math.min(count - 1, input.selected));

  // The furthest up the window can start and still hold the selected row.
  let highest = selected;
  let used = heightOf(selected, false);
  while (highest > 0) {
    const above = highest - 1;
    if (used + heightOf(above, true) > budget) break;
    used += heightOf(above, false);
    highest = above;
  }

  let first = Math.min(selected, Math.max(highest, input.first));
  const fill = (from: number) => {
    let lines = heightOf(from, true);
    let last = from;
    while (last + 1 < count && lines + heightOf(last + 1, false) <= budget) {
      last += 1;
      lines += heightOf(last, false);
    }
    return { last, lines };
  };
  let filled = fill(first);
  // A list that got shorter must not leave the bottom of the screen empty.
  while (first > 0 && filled.last === count - 1) {
    const next = fill(first - 1);
    if (next.last !== count - 1) break;
    first -= 1;
    filled = next;
  }
  return { first, last: Math.max(filled.last, selected) };
}

/** Every word typed must be somewhere in the row, in any order. */
export function matchesWords(text: string, words: readonly string[]): boolean {
  return words.every((word) => text.includes(word));
}

export function queryWords(query: string): readonly string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

/** The list with one row lifted out and put down on another. */
export function moveId(ids: readonly string[], id: string, to: number): readonly string[] {
  const from = ids.indexOf(id);
  const target = Math.max(0, Math.min(ids.length - 1, to));
  if (from < 0 || from === target) return ids;
  const next = ids.filter((candidate) => candidate !== id);
  next.splice(target, 0, id);
  return next;
}
