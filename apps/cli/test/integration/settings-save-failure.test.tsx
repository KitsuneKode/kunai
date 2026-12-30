import { expect, jest, spyOn, test } from "bun:test";

import { SettingsShell } from "@/app-shell/settings/SettingsShell";
import { disposeContainer } from "@/container/dispose-container";
import React, { act } from "react";

import { render } from "../harness/render-capture";
import { createIsolatedContainer } from "./helpers/isolated-container";

test("a settings save failure is visible and recorded without enabling analytics", async () => {
  const { container, dispose } = await createIsolatedContainer("settings-save-failure");
  const save = spyOn(container.config, "save").mockRejectedValue(new Error("disk write refused"));
  const diagnostics = spyOn(container.diagnosticsService, "record");
  const handle = render(
    <SettingsShell
      container={container}
      status={null}
      commandMode={false}
      initialSectionId="subheading:advanced"
      onClose={() => {}}
      onStatus={() => {}}
    />,
    { columns: 100, rows: 30 },
  );
  try {
    expect(handle.lastFrame()).toContain("Show memory use");
    jest.useFakeTimers();
    handle.stdin.enqueue("\r");
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(handle.lastFrame()).toContain("Couldn't save settings: disk write refused");
    // The reorder debounce must not submit an immediate edit a second time.
    expect(save).toHaveBeenCalledTimes(1);
    expect(
      diagnostics.mock.calls.some(
        ([event]) =>
          event.message === "Settings persist failed" &&
          event.context?.error === "disk write refused",
      ),
    ).toBe(true);
    expect(container.config.getRaw().analytics).toBe("unset");
    expect(container.config.getRaw().installId).toBe("");
  } finally {
    jest.useRealTimers();
    save.mockRestore();
    diagnostics.mockRestore();
    handle.unmount();
    await disposeContainer(container);
    dispose();
  }
});
