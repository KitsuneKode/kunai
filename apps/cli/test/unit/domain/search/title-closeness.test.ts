import { describe, expect, test } from "bun:test";

import { closestTitle, exactTitleFirst, titleCloseness } from "@/domain/search/title-closeness";

const candidates = (...titles: readonly [string, number][]) =>
  titles.map(([title, weight]) => ({ title, weight }));

describe("closestTitle", () => {
  // Candidates as Wikidata returned them for these searches.
  test.each([
    ["sevrance", "Severance", candidates(["Seance", 5], ["Conjuring", 11], ["Severance", 36])],
    [
      "braking bad",
      "Breaking Bad",
      candidates(["The Bad News Bears in Breaking Training", 6], ["Breaking Bad", 104]),
    ],
    [
      "interstellr",
      "Interstellar",
      candidates(["Interstella 5555", 26], ["Interstellar", 98], ["Interstellar War", 3]),
    ],
    ["the offise", "The Office", candidates(["The Office Wife", 4], ["The Office", 84])],
    ["frieran", "Frieren", candidates(["Frieren", 1], ["Crying Freeman", 0])],
    [
      "demon slyer",
      "Demon Slayer: Kimetsu no Yaiba",
      candidates(["Demon Slayer: Kimetsu no Yaiba", 8], ["Demon City", 40]),
    ],
    ["brekaing bad", "Breaking Bad", candidates(["Breaking Bad", 104])],
  ])("%s means %s", (typed, meant, titles) => {
    expect(closestTitle(typed, titles)).toBe(meant);
  });

  test("nothing near is not a guess", () => {
    expect(closestTitle("qwxzy plork", candidates(["Severance", 36], ["The Office", 84]))).toBe(
      null,
    );
  });

  test("the words already searched are never offered back", () => {
    expect(closestTitle("Severance", candidates(["Severance", 36]))).toBe(null);
  });

  test("three letters are too few to correct", () => {
    expect(closestTitle("ser", candidates(["Her", 50]))).toBe(null);
  });
});

test("accents, articles and punctuation do not count as mistakes", () => {
  expect(titleCloseness("amelie", "Amélie")).toBe(1);
  expect(titleCloseness("office", "The Office")).toBe(1);
  expect(titleCloseness("spider man", "Spider-Man")).toBe(1);
});

describe("exactTitleFirst", () => {
  const titles = (...names: readonly string[]) => names.map((title) => ({ title }));

  test("a full title typed exactly comes first", () => {
    expect(
      exactTitleFirst("the bear", titles("Bear in the Big House", "The Bear", "Bears"))[0]?.title,
    ).toBe("The Bear");
  });

  test("one word may be half a title, so the catalog's order stands", () => {
    const results = titles("Breaking Bad", "Breaking");
    expect(exactTitleFirst("breaking", results)).toBe(results);
  });
});
