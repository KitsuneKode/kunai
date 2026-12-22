import { expect, test } from "bun:test";

import { tracksFooterActions } from "@/app-shell/overlay-footer-actions";

test("the tracks panel only names keys that would do something", () => {
  const keys = (hasSwitchable: boolean, sourceSectionActive: boolean) =>
    tracksFooterActions({ hasSwitchable, sourceSectionActive }).map((action) => action.key);
  expect(keys(false, false)).toEqual(["↑↓", "←→", "/", "esc"]);
  expect(keys(true, true)).toEqual(["↑↓", "←→", "enter", "f", "/", "esc"]);
});
