import { expect, test } from "bun:test";

import { BrowseShell } from "@/app-shell/browse-shell";
import type { ContextualTipMoment } from "@/domain/session/contextual-tips";
import React, { act } from "react";

import { renderWithPointer } from "../../../support/pointer-render";

const FILMS = [
  { value: "first", label: "First Film", previewTitle: "First Film" },
  { value: "second", label: "Second Film", previewTitle: "Second Film" },
];

function browse() {
  const played: string[] = [];
  const moments: ContextualTipMoment[] = [];
  const page = renderWithPointer(
    <BrowseShell
      mode="series"
      provider="smoke"
      placeholder="Search title"
      initialResults={FILMS}
      commands={[]}
      onSearch={async () => ({ options: [], subtitle: "" })}
      onResolve={() => {}}
      onSubmit={(value: string) => played.push(value)}
      onCancel={() => {}}
      onTipMoment={(moment) => moments.push(moment)}
    />,
    { columns: 100, rows: 34 },
  );
  return { page, played, moments };
}

test("one click points at a result, the second plays it", async () => {
  const { page, played, moments } = browse();
  try {
    await act(async () => {});
    page.click("browse:row:1");
    await act(async () => {});
    expect(played).toEqual([]);
    expect(moments).toEqual(["row-clicked"]);
    page.click("browse:row:1");
    expect(played).toEqual(["second"]);
  } finally {
    page.unmount();
  }
});

test("a right click opens the title's page without playing it", async () => {
  const { page, played } = browse();
  try {
    await act(async () => {});
    page.rightClick("browse:row:1");
    await act(async () => {});
    expect(page.lastFrame()).toContain("Second Film");
    expect(page.lastFrame()).not.toContain("First Film");
    expect(played).toEqual([]);
  } finally {
    page.unmount();
  }
});
