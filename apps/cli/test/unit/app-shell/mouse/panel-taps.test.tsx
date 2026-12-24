import { describe, expect, test } from "bun:test";

import { ChecklistShell } from "@/app-shell/checklist-shell";
import type { GuideRow, GuideSectionRows } from "@/app-shell/guide-model";
import { GuideShell } from "@/app-shell/guide-shell";
import React, { act } from "react";

import { renderWithPointer } from "../../../support/pointer-render";

type Pointer = ReturnType<typeof renderWithPointer>;

const escapeRead = () =>
  act(async () => {
    // sleep-allow: Ink holds a lone ESC briefly to tell it from an escape sequence
    await Bun.sleep(60);
  });

function regionIds(ui: Pointer, prefix: string): string[] {
  return ui.dispatcher
    .debugRegions()
    .map((region) => region.id)
    .filter((id) => id.startsWith(prefix));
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
    tag: "",
  };
}

describe("Guide rows take taps", () => {
  const sections: GuideSectionRows[] = [
    {
      title: "Watch",
      rows: [guideRow("history", "/history"), guideRow("calendar", "/calendar")],
    },
  ];

  function render(commandMode: boolean, activated: string[], unveil = false) {
    return renderWithPointer(
      <GuideShell
        name="Guide"
        aside="Everything Kunai can do"
        sections={sections}
        unveil={unveil}
        commandMode={commandMode}
        statusNote={null}
        onActivate={(row) => activated.push(row.invocation)}
      />,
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

  test("Enter waits until the row it would run has been drawn", () => {
    const activated: string[] = [];
    const ui = render(false, activated, true);
    expect(ui.lastFrame()).not.toContain("/history");
    ui.stdin.enqueue(["\r"]);
    expect(activated).toEqual([]);
    ui.unmount();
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
    const chosen: number[][] = [];
    const ui = renderWithPointer(
      <ChecklistShell
        title="Download episodes"
        subtitle="Pick episodes"
        options={options}
        onSubmit={(values) => chosen.push(values)}
        onCancel={() => {}}
      />,
      { columns: 100, rows: 30 },
    );
    ui.click("checklist:row:0");
    ui.click("checklist:row:2");
    ui.click("checklist:row:0");
    expect(ui.lastFrame()).toContain("1 chosen");
    ui.click("stage:key:Enter");
    expect(chosen).toEqual([[3]]);
  });

  test("the footer's back clears a typed filter before it closes", async () => {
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
    ui.click("stage:key:Esc");
    // sleep-allow: Ink holds a lone ESC briefly; no clock seam
    await escapeRead();
    expect(cancelled).toBe(0);
    expect(ui.lastFrame()).toContain("Episode 1");
    ui.click("stage:key:Esc");
    // sleep-allow: Ink holds a lone ESC briefly; no clock seam
    await escapeRead();
    expect(cancelled).toBe(1);
  });
});
