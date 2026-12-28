import { test, expect } from "bun:test";

import { mergeBrowseQuery, splitBrowseQuery } from "@/app-shell/browse-filter-chips";
import { BrowseShell } from "@/app-shell/browse-shell";
import type { BrowseShellProps } from "@/app-shell/browse-shell-props";
import { parseSearchIntentText } from "@/domain/search/SearchIntentParser";
import { flushSearchHistory } from "@/services/persistence/search-history";
import React, { act } from "react";

import { render } from "../../harness/render-capture";

function browse(props: Partial<BrowseShellProps<string>>) {
  return render(
    <BrowseShell<string>
      mode="series"
      provider="videasy"
      initialQuery="smoke type:movie"
      placeholder="Search"
      commands={[]}
      onSearch={async () => ({ options: [], subtitle: "" })}
      onResolve={() => {}}
      onSubmit={() => {}}
      onCancel={() => {}}
      {...props}
    />,
    { columns: 100, rows: 30 },
  );
}
test("Esc cancels a submitted filter request at the source", async () => {
  let signal: AbortSignal | undefined;
  const hold = Promise.withResolvers<void>();
  const handle = browse({
    onSearch: async (_query, request?: AbortSignal) => {
      signal = request;
      await hold.promise;
      return { options: [], subtitle: "" };
    },
  });
  try {
    for (const key of ["\r", "\x1b[27u"])
      await act(async () => {
        handle.stdin.enqueue([key]);
        await Promise.resolve();
      });
    expect(signal?.aborted).toBe(true);
  } finally {
    handle.unmount();
    hold.resolve();
  }
});
test("completed empty startup searches open with filter recovery actions", () => {
  const handle = browse({ initialResults: [], initialSearchComplete: true });
  try {
    expect(handle.lastFrame()).toContain("Remove Films");
  } finally {
    handle.unmount();
  }
});
test("a warning never reverses a valid typed override or genre exclusion", () => {
  const active = splitBrowseQuery("type:movie genre:drama").filters;
  const merged = mergeBrowseQuery("smoke type:series genre:-drama year:bad", active);
  const parsed = parseSearchIntentText(merged.fullQuery);
  expect(parsed.filterState).toEqual(merged.state);
  expect(merged.warnings).toEqual(["Ignored unsupported filter year:bad"]);
});

test("a correction keeps the last mode and never rewrites pasted links", () => {
  const active = splitBrowseQuery("mode:series").filters;
  const merged = mergeBrowseQuery("smoke type:anime", active);
  const parsed = parseSearchIntentText(merged.fullQuery);
  expect(parsed.mode).toBe("anime");
  expect(merged.warnings).toEqual(["Interpreted type:anime as mode:anime"]);
  const link = "https://youtu.be/ABCdeFGhiJK";
  expect(mergeBrowseQuery(link, active).fullQuery).toBe(link);
});

test("a malformed token leaves an empty filtered result ready to recover", async () => {
  const asked: string[] = [];
  const handle = browse({
    initialQuery: "type:movie",
    onSearch: async (query) => {
      asked.push(query);
      return { options: [], subtitle: "" };
    },
  });
  try {
    for (const key of ["smoke type:series year:bad", "\r"]) {
      await act(async () => {
        handle.stdin.enqueue([key]);
        await Promise.resolve();
      });
    }
    expect(asked).toEqual(["smoke type:series"]);
    expect(handle.lastFrame()).toContain("Ignored unsupported filter year:bad");
    expect(handle.lastFrame()).toContain("Remove Series");
  } finally {
    handle.unmount();
    await flushSearchHistory();
  }
});
