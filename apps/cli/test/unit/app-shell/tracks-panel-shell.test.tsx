import { describe, expect, test } from "bun:test";

import { openTracks } from "@/app-shell/tracks-panel-nav";
import { TracksPanelShell, trackWords } from "@/app-shell/tracks-panel-shell";
import type { TrackCapability, TrackCapabilityGroup } from "@/domain/playback/track-capabilities";
import React from "react";

import { captureFrame } from "../../harness/render-capture";
import { renderWithPointer } from "../../support/pointer-render";

const row = (over: Partial<TrackCapability> & { label: string }): TrackCapability => ({
  section: "source",
  value: over.label,
  selected: false,
  enabled: true,
  risk: "normal",
  ...over,
});

const servers: TrackCapabilityGroup = {
  section: "source",
  title: "Server",
  selectable: true,
  rows: [
    row({ label: "Neon", selected: true, enabled: false, detail: "host cdn-1 · 1080p" }),
    row({ label: "Fade" }),
    row({ label: "Yoru", risk: "failed", reason: "Source timed out during resolve" }),
  ],
};

const subtitles = (labels: readonly string[]): TrackCapabilityGroup => ({
  section: "subtitle",
  title: "Subtitles",
  selectable: true,
  rows: labels.map((label, index) =>
    row({ section: "subtitle", label, value: String(index), selected: index === 0 }),
  ),
});

function panel(
  groups: readonly TrackCapabilityGroup[],
  over: Partial<React.ComponentProps<typeof TracksPanelShell>> = {},
) {
  return (
    <TracksPanelShell
      title="Severance"
      line="Season 2, episode 4"
      groups={groups}
      nav={openTracks(groups, [])}
      favorites={[]}
      columns={100}
      rows={30}
      {...over}
    />
  );
}

describe("TracksPanelShell", () => {
  test("shows what plays, what else there is, and what failed", () => {
    const frame = captureFrame(panel([servers, subtitles(["English"])]), { columns: 100 });
    expect(frame).toContain("Severance");
    expect(frame).toContain("Season 2, episode 4");
    expect(frame).toMatch(/Server\s+Subtitles/u);
    expect(frame).toMatch(/▌ Neon\s+1080p, playing/u);
    expect(frame).toMatch(/Yoru\s+took too long/u);
    expect(frame).not.toContain("cdn-1");
  });

  test("Enter is offered only where it does something", () => {
    const groups = [servers];
    const at = (optionIndex: number) =>
      captureFrame(panel(groups, { nav: { sectionIndex: 0, optionIndex } }), { columns: 100 });
    expect(at(0)).not.toContain("Enter");
    expect(at(1)).toContain("Enter use");
    expect(at(2)).toContain("Enter try again");
  });

  test("a favorite server moves up and carries its heart", () => {
    const frame = captureFrame(panel([servers], { favorites: ["fade"] }), { columns: 100 });
    expect(frame.indexOf("Fade")).toBeLessThan(frame.indexOf("Neon"));
    expect(frame).toContain("♥");
  });

  test.each([
    [40, 16],
    [60, 20],
    [80, 24],
    [140, 40],
  ])("a thousand subtitles stay inside %d by %d with the cursor in view", (columns, rows) => {
    const groups = [servers, subtitles(Array.from({ length: 1000 }, (_, i) => `Track ${i}`))];
    const frame = captureFrame(
      panel(groups, { columns, rows, nav: { sectionIndex: 1, optionIndex: 744 } }),
      { columns, rows },
    );
    const lines = frame.split("\n");
    expect(lines.length).toBeLessThanOrEqual(rows);
    expect(lines.every((line) => Bun.stringWidth(line) <= columns)).toBe(true);
    expect(frame).toContain("▌ Track 744");
    expect(frame).toContain("more");
  });

  test("keeps repeated language names tellable apart", () => {
    const frame = captureFrame(panel([subtitles(["English", "English", "Spanish"])]), {
      columns: 100,
    });
    expect(frame).toContain("English #1");
    expect(frame).toContain("English #2");
    expect(frame).not.toContain("Spanish #");
  });

  test("nothing playing says so", () => {
    expect(captureFrame(panel([]), { columns: 80 })).toContain("once something is playing");
  });

  test("a label from upstream cannot move the cursor", () => {
    const groups = [{ ...servers, rows: [row({ label: "Evil\u001b[2J\u001b[0;0H Label" })] }];
    const frame = captureFrame(panel(groups), { columns: 80 });
    expect(frame).toContain("Evil");
    expect(frame).not.toContain("[2J");
  });

  test("clicks reach the tab and the row", () => {
    const calls: string[] = [];
    const ui = renderWithPointer(
      panel([servers, subtitles(["English"])], {
        pointer: {
          section: (section) => calls.push(section),
          option: (section, value) => calls.push(`${section}:${value}`),
          move: (move) => calls.push(move),
        },
      }),
      { columns: 100 },
    );
    try {
      ui.click("tracks:option:source:Fade");
      ui.click("stage:tab:subtitle");
      expect(calls).toEqual(["source:Fade", "subtitle"]);
    } finally {
      ui.unmount();
    }
  });
});

test("the words after a name", () => {
  expect(trackWords(row({ label: "a", risk: "fallback" }))).toBe("not tried");
  expect(trackWords(row({ label: "a", risk: "unavailable", enabled: false }))).toBe(
    "not available",
  );
  expect(trackWords(row({ label: "a", risk: "failed", selected: true }))).toBe("didn't work");
  expect(trackWords(row({ label: "a" }))).toBe("");
});
