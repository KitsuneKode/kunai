import { describe, expect, test } from "bun:test";

import {
  FilterPanel,
  type FilterPanelContext,
  type FilterPanelOutcome,
} from "@/app-shell/filter-panel";
import { normalizeFilterState, type FilterState } from "@/domain/search/SearchIntent";
import React, { act } from "react";

import { stripAnsi } from "../../../harness/render-capture";
import { renderWithPointer } from "../../../support/pointer-render";

const ENTER = "\r";
const ESC = "\x1b[27u";
const UP = "\x1b[A";
const DOWN = "\x1b[B";
const RIGHT = "\x1b[C";
const LEFT = "\x1b[D";
const BACKSPACE = "\x7f";
const CTRL_S = "\x13";
const CTRL_U = "\x15";

const SCREEN_CTX: FilterPanelContext = {
  lane: "screen",
  year: 2026,
  downloads: false,
  hasResults: false,
};

function mountPanel(
  options: {
    readonly initial?: FilterState;
    readonly context?: FilterPanelContext;
    readonly canSave?: boolean;
    readonly columns?: number;
    readonly rows?: number;
  } = {},
) {
  const outcomes: FilterPanelOutcome[] = [];
  const handle = renderWithPointer(
    <FilterPanel
      initial={options.initial ?? normalizeFilterState({})}
      context={options.context ?? SCREEN_CTX}
      canSave={options.canSave}
      onClose={(outcome) => outcomes.push(outcome)}
    />,
    { columns: options.columns ?? 100, rows: options.rows ?? 30 },
  );
  const press = async (...keys: readonly string[]) => {
    for (const key of keys) {
      await act(async () => {
        handle.stdin.enqueue([key]);
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      });
    }
  };
  const frame = () => stripAnsi(handle.lastFrame() ?? "");
  return { handle, press, frame, outcomes };
}

describe("FilterPanel interaction", () => {
  test("wide layout shows all genres without scrolling, cycles Space, and applies on Enter", async () => {
    const { handle, press, frame, outcomes } = mountPanel({ columns: 100, rows: 30 });
    try {
      // Move from Type to Genre, enter choices
      await press(DOWN, RIGHT);
      const genreFrame = frame();
      expect(genreFrame).toContain("Action");
      expect(genreFrame).toContain("Western");
      expect(genreFrame).not.toContain("more");
      expect(genreFrame).toContain("Space turn on");

      // First Space turns Action on -> footer says rule out
      await press(" ");
      expect(frame()).toContain("✓ Action");
      expect(frame()).toContain("Space rule out");

      // Second Space rules Action out -> footer says clear
      await press(" ");
      expect(frame()).toContain("✕ not Action");
      expect(frame()).toContain("Space clear");

      // Move right to Adventure, turn it on, then Enter applies
      await press(RIGHT, " ", ENTER);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0]).toEqual({
        kind: "apply",
        filterState: normalizeFilterState({
          genres: ["adventure"],
          withoutGenres: ["action"],
        }),
      });
    } finally {
      handle.unmount();
    }
  });

  test("Backspace clears focused group, Ctrl+U clears all, Esc clears typed text before closing", async () => {
    const initial = normalizeFilterState({
      query: "matrix",
      genres: ["action"],
      minRating: 8,
    });
    const { handle, press, frame, outcomes } = mountPanel({ initial, columns: 100, rows: 30 });
    try {
      // Move to Genre (index 1), Backspace clears Genre only
      await press(DOWN, BACKSPACE);
      expect(frame()).not.toContain("✓ Action");
      expect(frame()).toContain("8 and up");

      // Ctrl+U clears remaining filters
      await press(CTRL_U);
      expect(frame()).toContain("No filters");

      // Type "hor", first Esc clears typed text, second Esc closes with cancel
      await press("h", "o", "r");
      expect(frame()).toContain("Horror");
      await press(ESC);
      expect(outcomes).toHaveLength(0);
      await press(ESC);
      expect(outcomes).toEqual([{ kind: "cancel" }]);
    } finally {
      handle.unmount();
    }
  });

  test("switching Type drops incompatible genre and announces it in one line", async () => {
    const initial = normalizeFilterState({ genres: ["horror"] });
    const { handle, press, frame, outcomes } = mountPanel({ initial, columns: 100, rows: 30 });
    try {
      // Type is group 0; enter choices, move down to Series, press Space
      await press(RIGHT, DOWN, " ");
      const after = frame();
      expect(after).toContain("Dropped Horror (not in Series)");
      await press(ENTER);
      expect(outcomes[0]).toEqual({
        kind: "apply",
        filterState: normalizeFilterState({ type: "series" }),
      });
    } finally {
      handle.unmount();
    }
  });

  test("narrow layout stacks one column, Enter/→ opens a group, ← returns, and Show results applies", async () => {
    const { handle, press, frame, outcomes } = mountPanel({ columns: 40, rows: 16 });
    try {
      // Groups list only — no side-by-side choices
      expect(frame()).toContain("Type");
      expect(frame()).not.toContain("Films");

      // Enter opens Type group
      await press(ENTER);
      expect(frame()).toContain("Films");
      expect(frame()).toContain("Series");

      // Space selects Films, ← goes back to groups
      await press(" ", LEFT);
      expect(frame()).toContain("Type");
      expect(frame()).toContain("Films");

      // Move up from Type wraps to Show results, Enter applies
      await press(UP, ENTER);
      expect(outcomes[0]).toEqual({
        kind: "apply",
        filterState: normalizeFilterState({ type: "movie" }),
      });
    } finally {
      handle.unmount();
    }
  });

  test("typing accepts a custom year range and offers Only titles with text when opened over results", async () => {
    const { handle, press, frame, outcomes } = mountPanel({
      context: { ...SCREEN_CTX, hasResults: true },
      columns: 100,
      rows: 30,
    });
    try {
      await press("1", "9", "9", "4", "-", "1", "9", "9", "9");
      const rangeFrame = frame();
      expect(rangeFrame).toContain("1994 to 1999");
      expect(rangeFrame).toContain('Only titles with "1994-1999"');

      // Space turns on 1994 to 1999, Enter applies it
      await press(" ", ENTER);
      expect(outcomes[0]).toEqual({
        kind: "apply",
        filterState: normalizeFilterState({ year: { from: 1994, to: 1999 } }),
      });
    } finally {
      handle.unmount();
    }
  });

  test("choosing Only titles with multi-word text over results returns narrow outcome", async () => {
    const { handle, press, frame, outcomes } = mountPanel({
      context: { ...SCREEN_CTX, hasResults: true },
      columns: 100,
      rows: 30,
    });
    try {
      await press("s", "m", "o", "k", "e", " ", "m", "o", "v", "i", "e");
      expect(frame()).toContain('Only titles with "smoke movie"');
      await press(ENTER);
      expect(outcomes).toEqual([{ kind: "narrow", text: "smoke movie" }]);
    } finally {
      handle.unmount();
    }
  });

  test("mouse clicks switch groups, toggle choices, and remove active filter words", async () => {
    const { handle, press, frame, outcomes } = mountPanel({ columns: 100, rows: 30 });
    try {
      await act(async () => {
        handle.click("filter-panel:group:genres");
      });
      await act(async () => {
        handle.click("filter-panel:choice:genres:horror");
      });
      expect(frame()).toContain("✓ Horror");

      await act(async () => {
        handle.click("filter-panel:active:genres:Horror");
      });
      expect(frame()).toContain("No filters");

      await act(async () => {
        handle.click("filter-panel:choice:genres:comedy");
      });
      await press(ENTER);
      expect(outcomes[0]).toEqual({
        kind: "apply",
        filterState: normalizeFilterState({ genres: ["comedy"] }),
      });
    } finally {
      handle.unmount();
    }
  });

  test("Ctrl+S saves ticked filters when canSave is true, or asks to turn one on first", async () => {
    const { handle, press, frame, outcomes } = mountPanel({
      canSave: true,
      columns: 100,
      rows: 30,
    });
    try {
      await press(CTRL_S);
      expect(outcomes).toHaveLength(0);
      expect(frame()).toContain("Turn on a filter first to save it");

      await press(RIGHT, " ", CTRL_S);
      expect(outcomes).toEqual([
        { kind: "save", filterState: normalizeFilterState({ type: "movie" }) },
      ]);
    } finally {
      handle.unmount();
    }
  });

  test("plain mode renders linearly without box-drawing dividers", async () => {
    const prev = process.env.KUNAI_PLAIN;
    process.env.KUNAI_PLAIN = "1";
    const { handle, frame } = mountPanel({
      initial: normalizeFilterState({ genres: ["horror"] }),
      columns: 120,
      rows: 30,
    });
    try {
      const output = frame();
      expect(output).toContain("Active filters: Horror");
      expect(output).not.toContain("│");
      expect(output).not.toContain("▌");
    } finally {
      if (prev === undefined) delete process.env.KUNAI_PLAIN;
      else process.env.KUNAI_PLAIN = prev;
      handle.unmount();
    }
  });
});
