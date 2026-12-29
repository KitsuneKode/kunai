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

async function press(handle: ReturnType<typeof browse>, keys: string[]) {
  for (const key of keys) {
    await act(async () => {
      handle.stdin.enqueue([key]);
      await Promise.resolve();
    });
  }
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
    await press(handle, ["\r", "\x1b[27u"]);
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
    await press(handle, ["smoke type:series year:bad", "\r"]);
    expect(asked).toEqual(["smoke type:series"]);
    expect(handle.lastFrame()).toContain("Ignored unsupported filter year:bad");
    expect(handle.lastFrame()).toContain("Remove Series");
  } finally {
    handle.unmount();
    await flushSearchHistory();
  }
});

test("peeling a filter during a slow search replaces the request with the remaining filters", async () => {
  const calls: string[] = [];
  const hold = Promise.withResolvers<void>();
  let first: AbortSignal | undefined;
  const handle = browse({
    initialQuery: "type:movie rating:8",
    onSearch: async (query, signal) => {
      calls.push(query);
      if (calls.length === 1) {
        first = signal;
        await hold.promise;
      }
      return { options: [], subtitle: "" };
    },
  });
  try {
    await press(handle, ["\r", "\x7f"]);
    expect(calls).toEqual(["type:movie rating:8", "type:movie"]);
    expect(first?.aborted).toBe(true);
    expect(handle.lastFrame()).toContain("Remove Films");
  } finally {
    handle.unmount();
    hold.resolve();
    await flushSearchHistory();
  }
});

test("a filtered search cancels an unfinished Popular request", async () => {
  let popular: AbortSignal | undefined;
  const hold = Promise.withResolvers<void>();
  const calls: string[] = [];
  const handle = browse({
    initialQuery: "",
    onLoadDiscovery: async (signal?: AbortSignal) => {
      popular = signal;
      await hold.promise;
      return { options: [], subtitle: "" };
    },
    onSearch: async (query) => {
      calls.push(query);
      return { options: [], subtitle: "" };
    },
  });
  try {
    await press(handle, ["\x14", "type:movie", "\r"]);
    expect(calls).toEqual(["type:movie"]);
    expect(popular?.aborted).toBe(true);
  } finally {
    handle.unmount();
    hold.resolve();
    await flushSearchHistory();
  }
});

test("removing the last pending filter prevents a late answer from reopening the list", async () => {
  const hold = Promise.withResolvers<void>();
  let signal: AbortSignal | undefined;
  const handle = browse({
    initialQuery: "type:movie",
    onSearch: async (_query, request) => {
      signal = request;
      await hold.promise;
      return { options: [{ label: "Old film", value: "old" }], subtitle: "1 result" };
    },
  });
  try {
    await press(handle, ["\r", "\x7f"]);
    await act(async () => {
      hold.resolve();
      await hold.promise;
    });
    expect(handle.lastFrame()).not.toContain("Old film");
    expect(signal?.aborted).toBe(true);
  } finally {
    handle.unmount();
    hold.resolve();
    await flushSearchHistory();
  }
});

test("startup recovery uses the same token order as the filter line", () => {
  const handle = browse({
    initialQuery: "smoke downloaded:true type:movie",
    initialResults: [],
    initialSearchComplete: true,
  });
  try {
    expect(handle.lastFrame()).toContain("Remove Downloaded");
  } finally {
    handle.unmount();
  }
});
