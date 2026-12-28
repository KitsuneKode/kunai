import { expect, test } from "bun:test";

import { updateSummary } from "@/app/serve/web/updates.js";

test("formats update states and actions plainly", () => {
  expect(
    updateSummary({ version: "0.7.0", mode: "auto", state: "up-to-date", action: "check" }),
  ).toEqual({
    text: "Up to date (0.7.0)",
    bad: false,
    action: { id: "check", label: "Check now" },
  });

  expect(
    updateSummary({
      version: "0.7.0",
      mode: "auto",
      state: "needs-permission",
      availableVersion: "0.8.0",
      detail: "Allow Kunai to install updates so new versions arrive automatically.",
      needsPermission: true,
      action: "allow",
    }),
  ).toEqual({
    text: "Allow Kunai to install updates so new versions arrive automatically.",
    bad: false,
    action: { id: "allow", label: "Allow" },
  });

  expect(
    updateSummary({
      version: "0.7.0",
      mode: "auto",
      state: "downloading",
      availableVersion: "0.8.0",
      progress: 42,
    }),
  ).toEqual({
    text: "Downloading 0.8.0… 42%",
    bad: false,
    action: null,
  });

  expect(
    updateSummary({
      version: "0.7.0",
      mode: "ask",
      state: "failed",
      availableVersion: "0.8.0",
      detail: "This update was signed with a different key.",
      action: "retry",
    }),
  ).toEqual({
    text: "This update was signed with a different key.",
    bad: true,
    action: { id: "retry", label: "Try again" },
  });

  expect(
    updateSummary({
      version: "0.7.0",
      mode: "auto",
      state: "up-to-date",
      needsPermission: true,
      action: "allow",
    }),
  ).toEqual({
    text: "Allow Kunai to install updates so new versions arrive automatically.",
    bad: false,
    action: { id: "allow", label: "Allow" },
  });
});
