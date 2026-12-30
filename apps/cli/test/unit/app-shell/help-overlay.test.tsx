import { describe, expect, test } from "bun:test";

import { KEYBINDINGS, helpSections } from "@/app-shell/keybindings";
import { buildHelpTabRows, HELP_TABS } from "@/app-shell/root-overlay-shell";
import React from "react";

import { captureFrame } from "../../harness/render-capture";

// Minimal Ink surface that renders the same {key, desc} rows HelpShell uses.
// Lets the test assert the registry-driven content via captureFrame without
// instantiating the full HelpShell (which needs a Container and overlay
// state context). This is the "no-drift" contract from keybindings.ts:7-9.
function HelpSurface({ tab }: { tab: string }) {
  const rows = buildHelpTabRows(tab);
  return React.createElement(
    "ink-box",
    { flexDirection: "column" },
    ...rows.map((row) =>
      React.createElement(
        "ink-box",
        { key: row.key, flexDirection: "row" },
        React.createElement("ink-text", { key: "k" }, row.key),
        React.createElement("ink-text", { key: "d" }, row.desc),
      ),
    ),
  );
}

describe("help overlay is registry-driven (P0-5)", () => {
  test("every binding label is reachable through the rendered help tabs", () => {
    // Render every tab and collect the labels that actually appear. The
    // promise from keybindings.ts:7-9 is "what is documented can never
    // drift from the keys that are actually bound." This test makes that
    // promise a hard guarantee.
    const rendered = new Set<string>();
    for (const tab of HELP_TABS) {
      const frame = captureFrame(React.createElement(HelpSurface, { tab }), { columns: 140 });
      for (const binding of KEYBINDINGS) {
        if (frame.includes(binding.label)) rendered.add(binding.label);
      }
    }
    const missing = KEYBINDINGS.filter(
      (binding) => !binding.helpOnly && !rendered.has(binding.label),
    );
    expect(missing.map((b) => `${b.id}: ${b.label}`)).toEqual([]);
  });

  test("binding keys are unique within a section", () => {
    for (const section of helpSections()) {
      const keys = section.items.map((item) => item.keys);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  test("browse help labels fit in a 60-column window without truncation", () => {
    const browse = helpSections().find((section) => section.group === "While browsing");
    expect(browse).toBeDefined();
    for (const item of browse?.items ?? []) {
      expect(item.label.length, item.label).toBeLessThanOrEqual(34);
    }
  });
});
