import { afterEach, describe, expect, test } from "bun:test";

import { RootContentSuspension } from "@/app-shell/RootContentSuspension";
import { __testing, sixelOverlayManager } from "@/app-shell/sixel-overlay";
import { PosterOutput } from "@/app-shell/SixelPosterPane";
import { Box } from "ink";
import React from "react";

import { captureFrame, render } from "../../harness/render-capture";

describe("PosterOutput", () => {
  test("renders an in-process text poster through Ink Text", () => {
    const placeholder = "▄▀\n▀▄";

    expect(
      captureFrame(<PosterOutput poster={{ kind: "text", placeholder, rows: 2, cols: 2 }} />),
    ).toContain(placeholder);
  });

  describe("on a page kept behind another", () => {
    const { runtime } = __testing;
    const original = { ...runtime };
    afterEach(() => void Object.assign(runtime, original));

    test("draws nothing while it is covered, and comes back with the page", () => {
      let written = "";
      runtime.isWindows = () => false;
      runtime.write = (text) => void (written += text);
      let waiting: (() => void)[] = [];
      runtime.schedule = (flush) => void waiting.push(flush);
      const settled = () => {
        const due = waiting;
        waiting = [];
        for (const flush of due) flush();
        const drawn = written;
        written = "";
        return drawn;
      };
      let cover = (_covered: boolean): void => {};
      let load = (_pixels: string): void => {};
      function Page() {
        const [covered, setCovered] = React.useState(true);
        const [pixels, setPixels] = React.useState("first");
        cover = setCovered;
        load = setPixels;
        return (
          <Box display={covered ? "none" : "flex"}>
            <RootContentSuspension suspended={covered}>
              <PosterOutput
                poster={{ kind: "sixel", sixel: pixels, rows: 2, cols: 4, overlayId: "covered" }}
              />
            </RootContentSuspension>
          </Box>
        );
      }
      const ui = render(<Page />);
      expect(settled()).not.toContain("first");
      React.act(() => load("second"));
      expect(settled()).not.toContain("second");
      React.act(() => cover(false));
      expect(settled()).toContain("second");
      // Another page takes the same place, and gives it back.
      React.act(() => cover(true));
      const pixels = { rect: { x: 0, y: 0, width: 4, height: 2 }, sixel: "theirs", owner: "them" };
      sixelOverlayManager.commit("covered", pixels);
      settled();
      sixelOverlayManager.unregister("covered", "them");
      React.act(() => cover(false));
      expect(settled()).toContain("second");
      ui.unmount();
    });
  });
});
