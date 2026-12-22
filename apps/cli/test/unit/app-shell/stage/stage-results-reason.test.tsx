import { expect, test } from "bun:test";

import { StageResults } from "@/app-shell/stage/stage-results";
import type { BrowseShellOption } from "@/app-shell/types";
import type { SearchResult } from "@/domain/types";
import React from "react";

import { captureFrame } from "../../../harness/render-capture";

const pick = (title: string, reason: string): BrowseShellOption<SearchResult> => ({
  label: title,
  previewTitle: title,
  previewMeta: ["Series", "2016", "7.6/10 TMDB"],
  value: {
    id: title,
    type: "series",
    title,
    year: "2016",
    overview: "",
    posterPath: null,
    pickReason: reason,
  },
});

function frameAt(width: number, isSaved?: () => boolean): string {
  return captureFrame(
    <StageResults
      options={[pick("Queen of the South", "Because you watched Breaking Bad")]}
      first={0}
      selectedIndex={0}
      total={1}
      listFocused
      width={width}
      rows={24}
      split={false}
      active={false}
      isSaved={isSaved}
      onWheel={() => {}}
      onRowHover={() => {}}
      onRowClick={() => {}}
      onRowOpen={() => {}}
    />,
    { columns: width },
  );
}

test("a pick says why it is there, and never cuts the reason short", () => {
  expect(frameAt(60)).toContain("Series  Because you watched Breaking Bad  ★ 7.6");
  expect(frameAt(44)).toContain("Series  Because you watched Breaking Bad");
  expect(frameAt(36)).toContain("Series  Like Breaking Bad  ★ 7.6");
});

test("saving a title shows on its row at once", () => {
  expect(frameAt(80, () => false)).not.toContain("Saved");
  expect(frameAt(80, () => true)).toContain("Saved");
});
