import { describe, expect, test } from "bun:test";

import {
  buildListRowLayoutFixtures,
  buildMediaListRowColumns,
  computeCalendarRowLayout,
  computeMediaListRowLayout,
  computeQueueRowLayout,
} from "@/app-shell/primitives/list-row-layout";
import { ListRow } from "@/app-shell/primitives/ListRow";
import { sanitizeTerminalText } from "@/app-shell/shell-text";
import React from "react";

import { render } from "../../harness/render-capture";

describe("list-row-layout", () => {
  test("media list layout keeps a flex title base instead of pre-consuming row width", () => {
    const layout = computeMediaListRowLayout(72, { hasEpisode: true, hasRecency: true });
    expect(layout.titleWidth).toBe(12);
    expect(layout.statusWidth).toBeGreaterThanOrEqual(12);
    expect(layout.recencyWidth).toBe(8);
  });

  test("calendar layout reserves wider status cells on wide rows", () => {
    const narrow = computeCalendarRowLayout(60);
    const wide = computeCalendarRowLayout(100);
    expect(wide.statusWidth).toBeGreaterThan(narrow.statusWidth);
  });

  test("queue layout scales progress column with shell width", () => {
    const narrow = computeQueueRowLayout(80);
    const wide = computeQueueRowLayout(160);
    expect(wide.progressWidth).toBeGreaterThan(narrow.progressWidth);
  });

  test("fixtures cover regression breakpoints with companion split", () => {
    const fixtures = buildListRowLayoutFixtures();
    expect(fixtures.map((fixture) => fixture.breakpoint)).toEqual([80, 100, 120, 160]);
    expect(fixtures.find((fixture) => fixture.breakpoint === 80)?.companion).toBe(false);
    expect(fixtures.find((fixture) => fixture.breakpoint === 120)?.companion).toBe(true);
    expect(fixtures.every((fixture) => fixture.rowWidth >= 20)).toBe(true);
  });

  test("narrow queue layout fits within 60 columns with gutters", () => {
    const layout = computeQueueRowLayout(56);
    const fixed = layout.stateWidth + layout.progressWidth + layout.metaWidth;
    expect(56 - 2 - fixed - 3).toBeGreaterThanOrEqual(layout.titleWidth);
  });

  test("ListRow keeps a one-column gutter between columns for narrow CJK and EN titles", () => {
    for (const [rowWidth, title] of [
      [44, "A Very Long Movie Title That Collides"],
      [40, "進撃の巨人 The Final Season 完結編"],
      [48, "葬送のフリーレン・とても長い日本語タイトル"],
    ] as const) {
      const layout = computeMediaListRowLayout(rowWidth, { hasEpisode: true, hasRecency: true });
      const columns = buildMediaListRowColumns({
        title,
        episodeCode: "S1 E12",
        statusLabel: "complete",
        statusColor: "green",
        recencyLabel: "2h ago",
        layout,
      });
      const h = render(
        React.createElement(ListRow, {
          selected: true,
          rowWidth,
          flexColumnIndex: layout.flexColumnIndex,
          columns,
        }),
        { columns: rowWidth, rows: 4 },
      );
      try {
        const plain = sanitizeTerminalText(h.lastFrame());
        expect(plain).toContain(" S1 E12 ");
        expect(plain).toContain(" complete ");
        expect(plain).toContain(" 2h ago");
      } finally {
        h.unmount();
      }
    }
  });
});
