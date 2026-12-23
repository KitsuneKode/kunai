import { describe, expect, test } from "bun:test";

import { measureColumns } from "@/app-shell/shell-text";
import { pickerKeys, StagePicker, toPickerRow } from "@/app-shell/stage/stage-picker";
import React from "react";

import { captureFrame } from "../../../harness/render-capture";
import { renderWithPointer } from "../../../support/pointer-render";

const options = Array.from({ length: 40 }, (_, index) => ({
  value: `1:${index + 1}`,
  label: `Episode ${index + 1}  ·  Part ${index + 1}`,
  detail: "May 6, 2019  ·  58 min",
  previewBody: index === 3 ? "What happens in the fourth part." : undefined,
}));

function picker(
  over: Partial<React.ComponentProps<typeof StagePicker>> = {},
  size = { columns: 120, rows: 34 },
) {
  return (
    <StagePicker
      kind="episode_picker"
      title="Chernobyl"
      season={1}
      online={false}
      options={options}
      total={options.length}
      selectedIndex={3}
      filter=""
      keys={pickerKeys({
        kind: "episode_picker",
        filtering: false,
        hasRows: true,
        canSwitchSeason: true,
        canMark: true,
        watched: false,
      })}
      columns={size.columns}
      rows={size.rows}
      covered={false}
      {...over}
    />
  );
}

describe("StagePicker", () => {
  test("names the show, the season and what is selected", () => {
    const frame = captureFrame(picker(), { columns: 120, rows: 34 });
    expect(frame).toContain("Chernobyl");
    expect(frame).toContain("Season 1, 40 episodes");
    expect(frame).toContain("What happens in the fourth part.");
    expect(frame).toContain("more");
    expect(frame).toContain("Enter play");
  });

  test.each([
    [80, 24],
    [60, 20],
    [40, 16],
  ])("fits %d by %d", (columns, rows) => {
    const frame = captureFrame(picker({}, { columns, rows }), { columns, rows });
    const lines = frame.split("\n");
    expect(Math.max(...lines.map((line) => measureColumns(line.trimEnd())))).toBeLessThanOrEqual(
      columns,
    );
    expect(lines.length).toBeLessThanOrEqual(rows);
    expect(frame).toContain("Enter play");
    expect(frame).toContain("▌  4  Part 4");
  });

  test("typing shows what was typed and how much is left", () => {
    const some = captureFrame(picker({ filter: "part 4", options: options.slice(3, 4) }), {
      columns: 100,
    });
    expect(some).toContain("part 4▏ 1 of 40");
    const none = captureFrame(picker({ filter: "zzz", options: [], selectedIndex: 0 }), {
      columns: 100,
    });
    expect(none).toContain("no episode by that name");
  });

  test("an empty list says why", () => {
    const frame = captureFrame(
      picker({
        options: [],
        total: 0,
        selectedIndex: 0,
        emptyMessage: "Nothing to pick from yet.",
      }),
      { columns: 100 },
    );
    expect(frame).toContain("Nothing to pick from yet.");
  });

  test("a click selects, a second picks", () => {
    const calls: string[] = [];
    const taps = {
      select: (index: number) => calls.push(`select:${index}`),
      activate: (index: number) => calls.push(`activate:${index}`),
    };
    const ui = renderWithPointer(picker({ taps }), { columns: 120 });
    ui.click("picker:row:4");
    ui.click("picker:row:3");
    ui.click("picker:row:3");
    expect(calls).toEqual(["select:4", "select:3", "activate:3"]);
  });
});

test("a row without an episode name stays whole", () => {
  expect(toPickerRow({ value: "s", label: "Season 2" }).name).toBe("Season 2");
  expect(toPickerRow({ value: "1", label: "Episode 12" })).toEqual({
    name: "Episode 12",
    facts: "",
  });
});

test("the keys only name what works", () => {
  const names = (input: Partial<Parameters<typeof pickerKeys>[0]>) =>
    pickerKeys({
      kind: "season_picker",
      filtering: false,
      hasRows: true,
      canSwitchSeason: false,
      canMark: false,
      watched: false,
      ...input,
    }).map((key) => `${key.key} ${key.label}`);
  expect(names({})).toEqual(["Enter choose", "Esc back", "type to find"]);
  expect(names({ filtering: true, hasRows: false })).toEqual(["Esc clear"]);
});
