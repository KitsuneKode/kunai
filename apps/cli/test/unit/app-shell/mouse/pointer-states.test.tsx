import { expect, test } from "bun:test";

import { MouseTarget } from "@/app-shell/mouse/MouseRegions";
import { StageActions, StageButton, StageKeyRow } from "@/app-shell/stage/stage-parts";
import { Box, Text } from "ink";
import React from "react";

import { renderWithPointer } from "../../../support/pointer-render";

function target(id: string, active = true) {
  return (
    <MouseTarget
      id={id}
      active={active}
      onClick={() => {}}
      render={(state) => <Text>{`${id} ${state}`}</Text>}
    />
  );
}

test("a target knows when the pointer is over it and when it is pressed", () => {
  const ui = renderWithPointer(
    <Box flexDirection="column">
      {target("play")}
      {target("stop")}
    </Box>,
  );
  expect(ui.lastFrame()).toContain("play idle");
  ui.hover("play");
  expect(ui.lastFrame()).toContain("play hover");
  expect(ui.lastFrame()).toContain("stop idle");
  ui.hover("stop");
  expect(ui.lastFrame()).toContain("play idle");
  expect(ui.lastFrame()).toContain("stop hover");
  ui.press("stop");
  expect(ui.lastFrame()).toContain("stop pressed");
  ui.unmount();
});

test("a target that turns off under the pointer goes back to idle", () => {
  let turn = (_on: boolean): void => {};
  function Turning() {
    const [on, setOn] = React.useState(true);
    turn = setOn;
    return target("play", on);
  }
  const ui = renderWithPointer(<Turning />);
  ui.hover("play");
  expect(ui.lastFrame()).toContain("play hover");
  React.act(() => turn(false));
  expect(ui.lastFrame()).toContain("play idle");
  React.act(() => turn(true));
  expect(ui.lastFrame()).toContain("play idle");
  ui.unmount();
});

test("pointing at stage controls never moves the words around them", () => {
  const ui = renderWithPointer(
    <Box flexDirection="column">
      <StageKeyRow keys={[{ key: "Esc", label: "back", press: "\x1b" }]} width={60} />
      <StageButton label="Play" />
      <StageActions id="act" labels={["One", "Two"]} selected={0} active onRun={() => {}} />
      <MouseTarget id="row" lift onClick={() => {}}>
        <Text>A row</Text>
      </MouseTarget>
    </Box>,
  );
  const before = ui.lastFrame();
  for (const id of ["stage:key:Esc", "stage:button:Play", "act:1", "row"]) {
    ui.hover(id);
    expect(ui.lastFrame()).toBe(before);
  }
  ui.unmount();
});
