// An empty list is never the end: Enter takes the next step, ↑ lists past
// searches, and the words follow you to another lane.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BrowseShell } from "@/app-shell/browse-shell";
import type { BrowseLaneCarry, BrowseShellSearchResponse, ShellAction } from "@/app-shell/types";
import type { SearchResult } from "@/domain/types";
import {
  addSearchQuery,
  flushSearchHistory,
  refreshSearchHistory,
} from "@/services/persistence/search-history";
import React, { act } from "react";

import { render } from "../../harness/render-capture";
import { applyStorageRootEnv } from "../../helpers/storage-env";

let storageRoot = "";
let restoreEnv: () => void = () => undefined;

beforeAll(() => {
  storageRoot = mkdtempSync(join(tmpdir(), "kunai-browse-next-steps-"));
  restoreEnv = applyStorageRootEnv(storageRoot);
});

afterAll(async () => {
  try {
    await flushSearchHistory();
  } finally {
    restoreEnv();
    rmSync(storageRoot, { recursive: true, force: true });
  }
});

type Response = BrowseShellSearchResponse<SearchResult>;
const EMPTY: Response = { options: [], subtitle: "" };

function mount(
  props: {
    readonly onSearch?: (query: string) => Promise<Response>;
    readonly onLoadDiscovery?: () => Promise<Response>;
  } = {},
) {
  const resolved: { action: ShellAction; carry?: BrowseLaneCarry }[] = [];
  const handle = render(
    <BrowseShell<SearchResult>
      mode="series"
      provider="movy"
      placeholder="Type a title"
      commands={[]}
      suggestionDebounceMs={0}
      onSearch={props.onSearch ?? (async () => EMPTY)}
      onLoadDiscovery={props.onLoadDiscovery ?? (async () => EMPTY)}
      onResolve={(action, _value, carry) => resolved.push({ action, carry })}
      onSubmit={() => {}}
      onCancel={() => {}}
    />,
    { columns: 100, rows: 40 },
  );
  const press = async (...keys: readonly string[]) => {
    for (const key of keys) {
      await act(async () => {
        handle.stdin.enqueue([key]);
        await new Promise<void>((resolve) => {
          setImmediate(resolve);
        });
      });
    }
  };
  return { handle, press, resolved };
}

const ENTER = "\r";
const RIGHT = "\u001b[C";
const UP = "\u001b[A";
const TAB = "\t";

describe("an empty search", () => {
  test("Enter runs the first step: the same words in anime", async () => {
    const { handle, press, resolved } = mount();
    try {
      await press("frieren", ENTER);
      expect(handle.lastFrame()).toContain("No match for “frieren” in series & films");
      expect(handle.lastFrame()).toContain("Try fewer words.");
      await press(ENTER);
      expect(resolved).toEqual([{ action: "anime-mode", carry: { query: "frieren", run: true } }]);
    } finally {
      handle.unmount();
    }
  });

  test("→ picks another step and typing goes back to searching", async () => {
    const searched: string[] = [];
    let popular = 0;
    const { handle, press, resolved } = mount({
      onSearch: async (query) => {
        searched.push(query);
        return EMPTY;
      },
      onLoadDiscovery: async () => {
        popular += 1;
        return EMPTY;
      },
    });
    try {
      await press("frieren", ENTER, "x", ENTER);
      expect(searched).toEqual(["frieren", "frierenx"]);
      await press(RIGHT, RIGHT, ENTER);
      expect(popular).toBe(1);
      expect(resolved).toEqual([]);
    } finally {
      handle.unmount();
    }
  });

  test("a failed search is tried again with Enter", async () => {
    const searched: string[] = [];
    const { handle, press } = mount({
      onSearch: async (query) => {
        searched.push(query);
        throw new Error("The catalog did not answer.");
      },
    });
    try {
      await press("dune", ENTER);
      expect(handle.lastFrame()).toContain("Try again");
      await press(ENTER);
      expect(searched).toEqual(["dune", "dune"]);
    } finally {
      handle.unmount();
    }
  });
});

test("a corrected search says what it searched for", async () => {
  const { handle, press } = mount({
    onSearch: async () => ({
      options: [
        {
          label: "Severance",
          value: {
            id: "95396",
            type: "series",
            title: "Severance",
            year: "2022",
            overview: "",
            posterPath: null,
          },
        },
      ],
      subtitle: "1 result",
      correctedTo: "Severance",
    }),
  });
  try {
    await press("sevrance", ENTER);
    const frame = handle.lastFrame() ?? "";
    expect(frame).toContain("❯ Severance");
    expect(frame).toContain("Nothing for “sevrance”");
  } finally {
    handle.unmount();
  }
});

test("Tab takes a half-typed title along without searching it", async () => {
  const { handle, press, resolved } = mount();
  try {
    await press("zelda", TAB);
    expect(resolved).toEqual([{ action: "toggle-mode", carry: { query: "zelda", run: false } }]);
  } finally {
    handle.unmount();
  }
});

test("↑ in an empty box lists past searches and Enter runs one", async () => {
  addSearchQuery("dune", "series");
  addSearchQuery("andor", "series");
  await flushSearchHistory();
  await refreshSearchHistory("series");
  const searched: string[] = [];
  const { handle, press } = mount({
    onSearch: async (query) => {
      searched.push(query);
      return EMPTY;
    },
  });
  try {
    expect(handle.lastFrame()).toContain("↑ recent");
    await press(UP);
    expect(handle.lastFrame()).toContain("Recent searches");
    await press("\u001b[B", ENTER);
    expect(searched).toEqual(["dune"]);
  } finally {
    handle.unmount();
  }
});
