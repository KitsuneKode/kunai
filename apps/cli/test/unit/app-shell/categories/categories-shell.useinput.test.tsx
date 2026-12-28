import { describe, expect, test } from "bun:test";

import { CategoriesShell } from "@/app-shell/categories/CategoriesShell";
import type { Category, SavedFilter } from "@/domain/search/categories";
import React, { act, useState } from "react";

import { captureFrame, render } from "../../../harness/render-capture";

const flush = () =>
  act(async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
  });
const waitEsc = () =>
  act(async () => {
    // sleep-allow: Ink waits briefly to disambiguate lone ESC from escape sequences
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
  });

function sampleSaved(overrides: Partial<SavedFilter> = {}): SavedFilter {
  return {
    id: "saved-1",
    name: "Rainy sci-fi",
    query: "type:movie genre:science-fiction rating:7",
    lane: "screen",
    createdAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("CategoriesShell", () => {
  test("fits screen starters, genres and decades at 100x30 without scrolling", () => {
    const frame = captureFrame(
      React.createElement(CategoriesShell, {
        initialMode: "series",
        savedFilters: [],
        year: 2026,
        onOpenCategory: () => {},
        onRemoveSavedFilter: () => null,
        onRestoreSavedFilter: () => {},
        onCancel: () => {},
      }),
      { columns: 100, rows: 30 },
    );
    expect(frame).toContain("Categories");
    expect(frame).toContain("Good places to start");
    expect(frame).toContain("Surprise me");
    expect(frame).toContain("Genres");
    expect(frame).toContain("Decades");
    expect(frame).not.toContain("more");
  });

  test("renders cleanly at narrow 40x16 and in plain mode", () => {
    const narrow = captureFrame(
      React.createElement(CategoriesShell, {
        initialMode: "series",
        savedFilters: [],
        year: 2026,
        onOpenCategory: () => {},
        onRemoveSavedFilter: () => null,
        onRestoreSavedFilter: () => {},
        onCancel: () => {},
      }),
      { columns: 40, rows: 16 },
    );
    expect(narrow).toContain("Good places to start");

    const prevPlain = process.env.KUNAI_PLAIN;
    process.env.KUNAI_PLAIN = "1";
    try {
      const plain = captureFrame(
        React.createElement(CategoriesShell, {
          initialMode: "series",
          savedFilters: [],
          year: 2026,
          onOpenCategory: () => {},
          onRemoveSavedFilter: () => null,
          onRestoreSavedFilter: () => {},
          onCancel: () => {},
        }),
        { columns: 80, rows: 24 },
      );
      expect(plain).toContain("[Series & films]");
      expect(plain).toContain("> Loved films");
      expect(plain).not.toContain("▌");
    } finally {
      if (prevPlain === undefined) delete process.env.KUNAI_PLAIN;
      else process.env.KUNAI_PLAIN = prevPlain;
    }
  });

  test("typing filters the grid, Esc clears text before cancelling, Tab reaches YouTube", async () => {
    let cancelled = 0;
    const opened: Category[] = [];
    const view = render(
      React.createElement(CategoriesShell, {
        initialMode: "series",
        savedFilters: [],
        year: 2026,
        onOpenCategory: (category) => opened.push(category),
        onRemoveSavedFilter: () => null,
        onRestoreSavedFilter: () => {},
        onCancel: () => {
          cancelled += 1;
        },
      }),
      { columns: 100, rows: 30 },
    );
    try {
      view.stdin.enqueue("scifi");
      await flush();
      expect(view.lastFrame()).toContain("Science fiction");
      expect(view.lastFrame()).not.toContain("Korean dramas");

      view.stdin.enqueue("\x1b");
      await waitEsc();
      expect(cancelled).toBe(0);
      expect(view.lastFrame()).toContain("Korean dramas");

      view.stdin.enqueue("\t");
      await flush();
      expect(view.lastFrame()).toContain("Airing now");

      view.stdin.enqueue("\t");
      await flush();
      expect(view.lastFrame()).toContain("Categories are for films, series and anime.");
      expect(view.lastFrame()).toContain("Videos");

      view.stdin.enqueue("\x1b");
      await waitEsc();
      expect(cancelled).toBe(1);
    } finally {
      view.unmount();
    }
  });

  test("Del removes a saved filter immediately and Ctrl+Z restores it", async () => {
    let latestItems: SavedFilter[] = [sampleSaved()];
    function Harness() {
      const [items, setItems] = useState<SavedFilter[]>([sampleSaved()]);
      latestItems = items;
      return React.createElement(CategoriesShell, {
        initialMode: "series",
        savedFilters: items,
        year: 2026,
        onOpenCategory: () => {},
        onRemoveSavedFilter: (id) => {
          const index = items.findIndex((item) => item.id === id);
          if (index < 0) return null;
          const removed = items[index];
          if (!removed) return null;
          setItems((current) => current.filter((item) => item.id !== id));
          return { removed, index };
        },
        onRestoreSavedFilter: (entry, index) => {
          setItems((current) => {
            const next = [...current];
            next.splice(index, 0, entry);
            return next;
          });
        },
        onCancel: () => {},
      });
    }

    const view = render(React.createElement(Harness), { columns: 100, rows: 30 });
    try {
      expect(view.lastFrame()).toContain("Yours");
      expect(view.lastFrame()).toContain("Rainy sci-fi");

      // Move from "Loved films" down 3 rows into "Yours" (row index 3, col 0).
      view.stdin.enqueue("\x1b[B");
      await flush();
      view.stdin.enqueue("\x1b[B");
      await flush();
      view.stdin.enqueue("\x1b[B");
      await flush();
      // Delete key (\x1b[3~).
      view.stdin.enqueue("\x1b[3~");
      await flush();

      expect(latestItems).toHaveLength(0);
      expect(view.lastFrame()).toContain("Ctrl+Z undoes it.");

      // Ctrl+Z.
      view.stdin.enqueue("\x1a");
      await flush();
      expect(latestItems.map((item) => item.name)).toEqual(["Rainy sci-fi"]);
    } finally {
      view.unmount();
    }
  });

  test("Ctrl+R opens a random category", async () => {
    const opened: Category[] = [];
    const view = render(
      React.createElement(CategoriesShell, {
        initialMode: "anime",
        savedFilters: [],
        year: 2026,
        onOpenCategory: (category) => opened.push(category),
        onRemoveSavedFilter: () => null,
        onRestoreSavedFilter: () => {},
        onCancel: () => {},
      }),
      { columns: 100, rows: 30 },
    );
    try {
      view.stdin.enqueue("\x12");
      await flush();
      expect(opened).toHaveLength(1);
      expect(opened[0]?.lane).toBe("anime");
    } finally {
      view.unmount();
    }
  });
});
