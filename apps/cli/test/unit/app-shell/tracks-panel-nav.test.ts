import { describe, expect, test } from "bun:test";

import { moveInTracks, openTracks, trackRows, tracksMoveFor } from "@/app-shell/tracks-panel-nav";
import type {
  TrackCapability,
  TrackCapabilityGroup,
  TrackCapabilitySection,
} from "@/domain/playback/track-capabilities";

function group(
  section: TrackCapabilitySection,
  labels: readonly string[],
  playing = 0,
): TrackCapabilityGroup {
  const rows = labels.map((label, index): TrackCapability => ({
    section,
    label,
    value: label,
    selected: index === playing,
    enabled: index !== playing,
    risk: "normal",
  }));
  return { section, title: section, rows, selectable: rows.some((row) => row.enabled) };
}

const groups = [
  group("provider", ["Videasy"]),
  group("source", ["Neon", "Fade", "Yoru"], 1),
  group("subtitle", ["Off", "English", "Spanish"], 1),
];

describe("tracks navigation", () => {
  test("opens where there is something to choose, on what plays now", () => {
    expect(openTracks(groups, [])).toEqual({ sectionIndex: 1, optionIndex: 1 });
    expect(openTracks(groups, [], "subtitle")).toEqual({ sectionIndex: 2, optionIndex: 1 });
  });

  test("left and right go round the kinds and land on what plays now", () => {
    const start = openTracks(groups, [], "subtitle");
    const wrapped = moveInTracks(start, "right", groups, []);
    expect(wrapped).toEqual({ sectionIndex: 0, optionIndex: 0 });
    expect(moveInTracks(wrapped, "left", groups, [])).toEqual(start);
  });

  test("up and down stay inside the list", () => {
    const start = openTracks(groups, [], "source");
    const top = moveInTracks(moveInTracks(start, "up", groups, []), "up", groups, []);
    expect(top.optionIndex).toBe(0);
    let state = top;
    for (let step = 0; step < 9; step += 1) state = moveInTracks(state, "down", groups, []);
    expect(state.optionIndex).toBe(2);
  });

  test("favorite servers come first, and the cursor counts the same way", () => {
    expect(trackRows(groups[1], ["yoru"]).map((row) => row.label)).toEqual([
      "Yoru",
      "Neon",
      "Fade",
    ]);
    expect(openTracks(groups, ["yoru"], "source").optionIndex).toBe(2);
  });

  test("nothing to show does not move", () => {
    const start = openTracks([], []);
    expect(moveInTracks(start, "right", [], [])).toEqual(start);
  });

  test("keys", () => {
    expect(tracksMoveFor("", { tab: true })).toBe("right");
    expect(tracksMoveFor("", { tab: true, shift: true })).toBe("left");
    expect(tracksMoveFor("j", {})).toBe("down");
    expect(tracksMoveFor("f", {})).toBeNull();
  });
});
