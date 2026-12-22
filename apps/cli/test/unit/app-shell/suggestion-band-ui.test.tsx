import { describe, expect, test } from "bun:test";

import { InputField } from "@/app-shell/shell-frame";
import { measureColumns } from "@/app-shell/shell-text";
import { getSuggestionBandRowCount, SearchSuggestionBand } from "@/app-shell/suggestion-band-ui";
import { buildSuggestionBand } from "@/domain/search/suggestion-engine";
import { Box, Text } from "ink";

import { render, stripAnsi } from "../../harness/render-capture";

describe("bounded suggestion surface", () => {
  test.each([24, 40, 60, 100])(
    "long non-Latin metadata fits %i columns and mark the selection",
    (width) => {
      const model = buildSuggestionBand({
        query: "東京",
        local: [],
        remotePending: false,
        remote: [
          {
            id: "jp",
            title: "東京の物語と長い名前".repeat(8),
            source: "catalog",
            meta: "2026 · 映画".repeat(10),
            badge: "お気に入り".repeat(8),
            value: "jp",
          },
        ],
      });
      const h = render(<SearchSuggestionBand model={model} selectedIndex={0} width={width} />, {
        columns: width,
        rows: 40,
      });
      try {
        const frame = stripAnsi(h.lastFrame());
        expect(frame).toContain("▌");
        expect(frame).toContain("東京");
        expect(frame.split("\n").every((line) => measureColumns(line) <= width)).toBe(true);
      } finally {
        h.unmount();
      }
    },
  );
});

test("a bounded window follows the last selection and accounts for every rendered row", () => {
  const model = buildSuggestionBand({
    query: "du",
    local: [],
    remotePending: false,
    remote: Array.from({ length: 6 }, (_, i) => ({
      id: String(i),
      title: `Dune chapter ${i + 1}`,
      source: "catalog" as const,
      meta: "2026 · Movie",
      value: i,
    })),
  });
  for (const selectedIndex of [-1, 0, 5]) {
    const h = render(
      <SearchSuggestionBand model={model} selectedIndex={selectedIndex} width={60} maxRows={5} />,
      { columns: 60, rows: 30 },
    );
    try {
      const lines = stripAnsi(h.lastFrame()).split("\n");
      expect(lines.length).toBe(getSuggestionBandRowCount(model, 5));
      expect(lines.length).toBe(5);
      if (selectedIndex >= 0) expect(h.lastFrame()).toContain(`Dune chapter ${selectedIndex + 1}`);
    } finally {
      h.unmount();
    }
  }
});

test("empty, pending, missing metadata and joined emoji remain bounded", () => {
  for (const pending of [false, true]) {
    const model = buildSuggestionBand({
      query: "du",
      local: [],
      remote: [],
      remotePending: pending,
    });
    const h = render(<SearchSuggestionBand model={model} width={24} />, { columns: 24, rows: 30 });
    try {
      expect(
        h
          .lastFrame()
          .split("\n")
          .every((line) => measureColumns(stripAnsi(line)) <= 24),
      ).toBe(true);
    } finally {
      h.unmount();
    }
  }
  const model = buildSuggestionBand({
    query: "du",
    local: [],
    remotePending: false,
    remote: [{ id: "emoji", title: "Dune 👩🏽‍🚀 é adventures", source: "catalog", value: 1 }],
  });
  const h = render(<SearchSuggestionBand model={model} selectedIndex={0} width={24} />, {
    columns: 24,
    rows: 30,
  });
  try {
    expect(h.lastFrame()).toContain("👩🏽‍🚀");
    expect(h.lastFrame()).not.toContain("undefined");
  } finally {
    h.unmount();
  }
});

test("nothing to pick and nothing coming takes no rows", () => {
  const model = buildSuggestionBand({ query: "zz", local: [], remote: [], remotePending: false });
  expect(getSuggestionBandRowCount(model)).toBe(0);
});

test("a short terminal keeps the typed line and every suggestion row apart", () => {
  const model = buildSuggestionBand({
    query: "du",
    local: [],
    remotePending: false,
    remote: [{ id: "dune", title: "Dune", meta: "2026", source: "catalog", value: 1 }],
  });
  const h = render(
    <Box height={6} flexDirection="column">
      <InputField line label="Search" value="du" onChange={() => {}} maxWidth={60} />
      <SearchSuggestionBand model={model} selectedIndex={0} width={60} maxRows={4} />
      <Text>Keys</Text>
    </Box>,
    { columns: 60, rows: 30 },
  );
  try {
    const lines = stripAnsi(h.lastFrame()).split("\n");
    const at = (text: string) => lines.findIndex((line) => line.includes(text));
    expect(at("❯ du")).toBe(0);
    expect(at("▌ Dune")).toBeGreaterThan(0);
    expect(at("Keys")).toBeGreaterThan(at("▌ Dune"));
  } finally {
    h.unmount();
  }
});
