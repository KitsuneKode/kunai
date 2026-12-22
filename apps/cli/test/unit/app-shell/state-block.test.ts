import { describe, expect, test } from "bun:test";

import { kannaLinesFor } from "@/app-shell/kanna-voice";
import { StateBlock } from "@/app-shell/primitives/StateBlock";
import { getStateBlockGlyph, getStateBlockTone } from "@/app-shell/primitives/StateBlock.model";
import React from "react";

import { render } from "../../harness/render-capture";

describe("StateBlock helpers", () => {
  test("maps state kind to glyphs", () => {
    expect(getStateBlockGlyph("loading")).toBe("◐");
    expect(getStateBlockGlyph("empty")).toBe("·");
    expect(getStateBlockGlyph("info")).toBe("●");
    expect(getStateBlockGlyph("success")).toBe("✓");
    expect(getStateBlockGlyph("error")).toBe("×");
  });

  test("maps errors to danger tone and success to ok tone", () => {
    expect(getStateBlockTone("error")).toBe("danger");
    expect(getStateBlockTone("success")).toBe("success");
  });

  test("suppressCompanion omits the empty companion line when sibling rows exist", () => {
    const h = render(
      React.createElement(StateBlock, {
        model: {
          kind: "empty",
          title: "Search for a title",
          suppressCompanion: true,
        },
      }),
      { columns: 80, rows: 10 },
    );
    try {
      const frame = h.lastFrame();
      expect(frame).toContain("Search for a title");
      for (const line of kannaLinesFor("empty")) {
        expect(frame).not.toContain(line);
      }
    } finally {
      h.unmount();
    }
  });
});
