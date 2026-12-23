import { describe, expect, test } from "bun:test";

import { rankSearch } from "../lib/rank-search";

const page = (content: string) => ({ type: "page", content });
const text = (content: string) => ({ type: "text", content });

describe("rankSearch", () => {
  test("a page named after the search comes first, with its passages", () => {
    const ranked = rankSearch(
      [page("Install"), text("on Windows"), page("Kunai on <mark>Windows</mark>"), text("Open it")],
      "windows ",
    );
    expect(ranked.map((item) => item.content)).toEqual([
      "Kunai on <mark>Windows</mark>",
      "Open it",
      "Install",
      "on Windows",
    ]);
  });

  test("a long page shows four passages at most", () => {
    const passages = Array.from({ length: 9 }, (_, index) => text(`mpv ${index}`));
    expect(rankSearch([page("Install"), ...passages, page("Glossary")], "mpv")).toHaveLength(6);
  });

  test("the order stays when no title matches", () => {
    const results = [page("Install"), page("Glossary")];
    expect(rankSearch(results, "seek")).toEqual(results);
  });
});
