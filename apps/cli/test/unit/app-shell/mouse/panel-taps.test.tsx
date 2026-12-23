import { describe, expect, test } from "bun:test";

import { ChecklistShell } from "@/app-shell/checklist-shell";
import type { GuideRow, GuideSectionRows } from "@/app-shell/guide-model";
import { GuideShell } from "@/app-shell/guide-shell";
import { OverlayLayoutProvider } from "@/app-shell/overlay-layout-context";
import React from "react";

import { renderWithPointer } from "../../../support/pointer-render";

type Pointer = ReturnType<typeof renderWithPointer>;

function regionIds(ui: Pointer, prefix: string): string[] {
  return ui.dispatcher
    .debugRegions()
    .map((region) => region.id)
    .filter((id) => id.startsWith(prefix));
}

/** Footer targets carry a per-mount id; find one by its key. */
function footerId(ui: Pointer, key: string): string {
  const id = ui.dispatcher
    .debugRegions()
    .map((region) => region.id)
    .find((candidate) => candidate.includes(`:footer:${key}:`));
  if (!id) throw new Error(`footer action ${key} is not a target`);
  return id;
}

// ---------------------------------------------------------------------------
// Guide
// ---------------------------------------------------------------------------

function guideRow(command: GuideRow["command"], invocation: string): GuideRow {
  return {
    command,
    invocation,
    description: `${invocation} does a thing`,
    note: undefined,
    enabled: true,
    reason: undefined,
    surface: "run",
  };
}

describe("Guide rows take taps", () => {
  const sections: GuideSectionRows[] = [
    {
      title: "Watch",
      blurb: "Find something",
      rows: [guideRow("history", "/history"), guideRow("calendar", "/calendar")],
    },
  ];

  function render(commandMode: boolean, activated: string[]) {
    return renderWithPointer(
      // The guide sizes its rows from the overlay it is mounted in.
      <OverlayLayoutProvider
        value={{ contentRows: 30, contentColumns: 96, chromeRows: 4, listMaxVisible: 10 }}
      >
        <GuideShell
          sections={sections}
          maxRows={12}
          commandMode={commandMode}
          commandInput=""
          commandCursor={0}
          commands={[]}
          highlightedIndex={0}
          footerActions={[]}
          statusNote={null}
          onActivate={(row) => activated.push(row.invocation)}
        />
      </OverlayLayoutProvider>,
      { columns: 100, rows: 30 },
    );
  }

  test("a tap selects an entry and a second tap runs it; headers are not targets", () => {
    const activated: string[] = [];
    const ui = render(false, activated);
    expect(regionIds(ui, "guide:row:")).toEqual(["guide:row:history", "guide:row:calendar"]);
    ui.click("guide:row:calendar");
    expect(activated).toEqual([]);
    expect(ui.lastFrame()).toMatch(/▌ \/calendar/);
    ui.click("guide:row:calendar");
    expect(activated).toEqual(["/calendar"]);
  });

  test("the wheel stops at the last entry instead of wrapping", () => {
    const ui = render(false, []);
    ui.wheel("guide:row:history", "down");
    ui.wheel("guide:row:history", "down");
    expect(ui.lastFrame()).toMatch(/▌ \/calendar/);
  });

  test("command mode turns taps off", () => {
    expect(regionIds(render(true, []), "guide:row:")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

describe("Checklist rows take taps", () => {
  const options = [
    { value: 1, label: "Episode 1" },
    { value: 2, label: "Episode 2" },
    { value: 3, label: "Episode 3" },
  ];

  test("one tap toggles a row; the footer's confirm submits the checked set", () => {
    const ui = renderWithPointer(
      <ChecklistShell
        title="Download episodes"
        subtitle="Pick episodes"
        options={options}
        onSubmit={() => {}}
        onCancel={() => {}}
      />,
      { columns: 100, rows: 30 },
    );
    ui.click("checklist:row:0");
    ui.click("checklist:row:2");
    ui.click("checklist:row:0");
    ui.click(footerId(ui, "enter"));
    // The confirm flash names the count before handing off: only row 2 stayed checked.
    const frame = ui.lastFrame() ?? "";
    expect(frame).toContain("Selected");
    expect(frame).toContain("1 item");
  });

  test("the footer's back clears a typed filter before it closes", () => {
    let cancelled = 0;
    const ui = renderWithPointer(
      <ChecklistShell
        title="Download episodes"
        subtitle="Pick episodes"
        options={options}
        initialFilter="Episode 3"
        onSubmit={() => {}}
        onCancel={() => {
          cancelled += 1;
        }}
      />,
      { columns: 100, rows: 30 },
    );
    ui.click(footerId(ui, "esc"));
    expect(cancelled).toBe(0);
    expect(ui.lastFrame()).toContain("Episode 1");
    ui.click(footerId(ui, "esc"));
    expect(cancelled).toBe(1);
  });
});
