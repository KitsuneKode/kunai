import { describe, expect, test } from "bun:test";

import { decideRowTap } from "@/app-shell/mouse/row-tap";
import { createRootPickerActions } from "@/app-shell/root-overlay-taps";
import { SourcePicker } from "@/app-shell/source-picker";
import type { Container } from "@/container";
import React from "react";

import { renderWithPointer } from "../../../support/pointer-render";

describe("decideRowTap", () => {
  test("a tap selects; a second tap on the same selected row activates", () => {
    const first = decideRowTap<string>(null, "b", false);
    expect(first).toEqual({ outcome: "select", nextPreviousTap: "b" });
    const second = decideRowTap(first.nextPreviousTap, "b", true);
    expect(second).toEqual({ outcome: "activate", nextPreviousTap: null });
  });

  test("an already-selected row still needs two taps, so a stray tap never launches", () => {
    // The cursor starts on row 0; one tap there only remembers it.
    expect(decideRowTap<number>(null, 0, true).outcome).toBe("select");
    // A tap elsewhere in between resets it.
    expect(decideRowTap<number>(1, 0, true).outcome).toBe("select");
  });
});

describe("Source rows take taps", () => {
  const options = [
    { value: "movy", label: "Movy" },
    { value: "vidlink", label: "VidLink" },
  ];
  function Harness({ calls }: { readonly calls: string[] }) {
    const [index, setIndex] = React.useState(0);
    return (
      <SourcePicker
        options={options}
        index={index}
        find={{ value: "", cursor: 0 }}
        onSelect={(at) => {
          calls.push(`select:${at}`);
          setIndex(at);
        }}
        onActivate={(at) => calls.push(`activate:${at}`)}
      />
    );
  }

  test("one tap brings a source into focus, the next one uses it", () => {
    const calls: string[] = [];
    const ui = renderWithPointer(<Harness calls={calls} />, { columns: 100 });
    ui.click("source-lantern:vidlink");
    ui.click("source-lantern:vidlink");
    expect(calls).toEqual(["select:1", "activate:1"]);
  });

  test("rows answer the same way where the lanterns don't fit", () => {
    const calls: string[] = [];
    const ui = renderWithPointer(<Harness calls={calls} />, { columns: 100, rows: 12 });
    ui.click("source-picker:row:vidlink");
    ui.click("source-picker:row:vidlink");
    expect(calls).toEqual(["select:1", "activate:1"]);
  });
});

describe("createRootPickerActions", () => {
  function fakeContainer() {
    type Transition = Parameters<Container["stateManager"]["dispatch"]>[0];
    const dispatched: Transition[] = [];
    // SAFETY: the picker actions only call stateManager.dispatch on this fake.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- partial container fake
    const container = {
      stateManager: { dispatch: (event: Transition) => dispatched.push(event) },
    } as unknown as Container;
    return { container, dispatched };
  }

  test("media pickers move by delta and resolve the tapped option", () => {
    const { container, dispatched } = fakeContainer();
    const actions = createRootPickerActions({
      container,
      // SAFETY: the picker actions read only the overlay fields this test sets.
      overlay: {
        type: "episode_picker",
        id: "picker-1",
        title: "Episodes",
        options: [],
      } as never,
      commandMode: false,
      pickerSelectedIndex: 3,
      providerOptions: [],
      mediaPickerOptions: [{ value: "a" }, { value: "b" }, { value: "c" }, { value: "d" }],
      setSelectedIndex: () => {},
    });
    actions.taps?.select(1);
    actions.taps?.activate(2);
    expect(dispatched).toEqual([
      { type: "MOVE_PICKER_SELECTION", id: "picker-1", delta: -2 },
      { type: "RESOLVE_PICKER", id: "picker-1", value: "c" },
    ]);
  });

  test("command mode turns taps off", () => {
    const { container } = fakeContainer();
    const actions = createRootPickerActions({
      container,
      // SAFETY: the picker actions read only the overlay fields this test sets.
      overlay: { type: "provider_picker" } as never,
      commandMode: true,
      pickerSelectedIndex: 0,
      providerOptions: [{ value: "videasy" }],
      mediaPickerOptions: [],
      setSelectedIndex: () => {},
    });
    expect(actions.taps).toBeNull();
  });
});
