import { afterEach, expect, test } from "bun:test";

import {
  clearRootContentSession,
  getRootContentSession,
  mountRootContent,
  useRootContentSession,
} from "@/app-shell/root-content-state";
import { Text } from "ink";
import React, { act } from "react";

import { render } from "../../harness/render-capture";

afterEach(() => clearRootContentSession());

function Host() {
  return useRootContentSession()?.element ?? <Text>nothing</Text>;
}

function open(kind: "browse" | "picker", words: string) {
  return mountRootContent<null>({
    kind,
    fallbackValue: null,
    renderContent: () => <Text>{words}</Text>,
  });
}

test("a finished browse stays painted until the next screen, but is no longer live", () => {
  const browse = open("browse", "results");
  const handle = render(<Host />);
  try {
    act(() => browse.close(null));
    expect(getRootContentSession()).toBeNull();
    expect(handle.lastFrame()).toContain("results");
    act(() => {
      open("browse", "anime results");
    });
    expect(handle.lastFrame()).toContain("anime results");
  } finally {
    handle.unmount();
  }
});

test("a picker closes at once", () => {
  const picker = open("picker", "pick one");
  const handle = render(<Host />);
  try {
    act(() => picker.close(null));
    expect(handle.lastFrame()).toContain("nothing");
  } finally {
    handle.unmount();
  }
});
