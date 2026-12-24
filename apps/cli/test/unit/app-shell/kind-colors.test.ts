import { describe, expect, test } from "bun:test";

import { strengthColor } from "@/app-shell/shell-theme";
import { listThemes, wcagContrastRatio } from "@kunai/design";

const KINDS = ["typeAnime", "typeSeries", "typeMovie", "typeVideo"] as const;

describe.each(listThemes().map((theme) => [theme.name, theme.palette] as const))(
  "the kinds in %s",
  (_name, palette) => {
    test("can be read on the page and on the selected row", () => {
      for (const kind of KINDS) {
        for (const ground of [palette.bg, palette.surfaceActive]) {
          expect(wcagContrastRatio(palette[kind], ground), kind).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    test("are four colours, and none of them is the one for Enter", () => {
      expect(new Set([palette.accent, ...KINDS.map((kind) => palette[kind])]).size).toBe(5);
    });
  },
);

describe("episode ratings", () => {
  test("get closer to the colour of the show the better the episode", () => {
    const steps = [1, 2, 3, 4].map((heat) => strengthColor(heat, "#4ad0cf"));
    expect(new Set(steps).size).toBe(4);
    expect(steps.at(-1)).toBe("#4ad0cf");
  });

  test("stay in named colours on a terminal that has only those", () => {
    expect(strengthColor(4, "cyan")).toBe("cyan");
    expect(strengthColor(1, "cyan")).not.toBe("cyan");
  });
});
