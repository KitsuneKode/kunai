import { describe, expect, test } from "bun:test";

import { decodePlaybackTargetWebCode, encodePlaybackTargetShortCode } from "@kunai/types";

import docsArt from "../lib/brand/social-art/docs.json";
import { headlineSize, socialCard } from "../lib/brand/social-card";
import {
  clipLine,
  splitHeadline as splitHeadlineWith,
  splitToFit,
} from "../lib/brand/split-headline";
import { positionFor, startFor, titleFor } from "../lib/share-presentation";

/** The share card's empty-title fallback, which these cases were written against. */
const splitHeadline = (title: string) => splitHeadlineWith(title, "Shared with Kunai");

describe("splitHeadline", () => {
  test("a short title stays on one line", () => {
    expect(splitHeadline("Dune")).toEqual(["Dune"]);
    expect(splitHeadline("Attack on Titan")).toEqual(["Attack on Titan"]);
  });

  test("a long title balances across two lines instead of filling the first", () => {
    const [head, tail] = splitHeadline("Attack on Titan The Final Season Part 2");
    expect(tail).toBeDefined();
    // The point of balancing: neither line is a scrap.
    expect(Math.abs((head?.length ?? 0) - (tail?.length ?? 0))).toBeLessThan(10);
    expect(`${head} ${tail}`).toBe("Attack on Titan The Final Season Part 2");
  });

  test("a single unbroken word is cut rather than allowed to overflow", () => {
    const lines = splitHeadline("Supercalifragilisticexpialidocious");
    expect(lines).toHaveLength(2);
    expect(lines.every((line) => line.length <= 22)).toBe(true);
  });

  test("surrounding whitespace never becomes a line", () => {
    expect(splitHeadline("   Dune   ")).toEqual(["Dune"]);
  });

  test("a single token past two lines is marked, never silently cut", () => {
    const long = "Pneumonoultramicroscopicsilicovolcanoconiosisandmore";
    expect(long.length).toBeGreaterThan(44);
    const lines = splitHeadline(long);
    expect(lines).toHaveLength(2);
    // The reader must be able to tell the title continued.
    expect(lines[1]?.endsWith("\u2026")).toBe(true);
  });

  test("a single token that fits two lines keeps every character", () => {
    const exact = "a".repeat(44);
    expect(splitHeadline(exact).join("")).toBe(exact);
  });

  test("a title that is only whitespace still names the card", () => {
    // An empty headline on an otherwise complete card reads as a broken render.
    expect(splitHeadline("")).toEqual(["Shared with Kunai"]);
    expect(splitHeadline("   \t\n ")).toEqual(["Shared with Kunai"]);
  });

  test("embedded newlines and tabs collapse instead of reaching satori raw", () => {
    expect(splitHeadline("Attack\non\nTitan")).toEqual(["Attack on Titan"]);
    expect(splitHeadline("A\tB")).toEqual(["A B"]);
  });

  test("a long word run is marked rather than overflowing the card", () => {
    const lines = splitHeadline(`${"alpha ".repeat(12)}omega`);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(22);
  });
});

describe("splitToFit", () => {
  const fit = (title: string) =>
    splitToFit(title, "Shared with Kunai", (lines) => headlineSize(lines, 520));

  test("a long title is set larger than two lines would allow", () => {
    const title = "The Lord of the Rings: The Rings of Power";
    expect(fit(title).join(" ")).toBe(title);
    expect(headlineSize(fit(title), 520)).toBeGreaterThan(headlineSize(splitHeadline(title), 520));
  });

  test("a film with a very long name keeps every word", () => {
    const title = "Dr. Strangelove or: How I Learned to Stop Worrying and Love the Bomb";
    expect(fit(title).join(" ")).toBe(title);
    expect(fit(title).length).toBeLessThanOrEqual(4);
  });

  test("a number never gets a line of its own", () => {
    expect(fit("Caminandes 3: Llamigos")).not.toContain("3:");
  });

  test("a short, empty or single-word title is left as it was", () => {
    expect(fit("Dune")).toEqual(["Dune"]);
    expect(fit("  ")).toEqual(["Shared with Kunai"]);
  });
});

describe("clipLine", () => {
  test("a sentence that fits is returned as written", () => {
    expect(clipLine("Install Kunai and mpv.", 96)).toBe("Install Kunai and mpv.");
  });

  test("an over-long sentence ends on a word and is marked", () => {
    const clipped = clipLine(
      "Install Kunai, put it on your PATH, install mpv, run setup, and finish",
      40,
    );
    expect(clipped.endsWith("…")).toBe(true);
    expect(clipped.length).toBeLessThanOrEqual(40);
    // Never a half word: whatever precedes the ellipsis is a whole word of the input.
    const lastWord = clipped.slice(0, -1).split(" ").at(-1) ?? "";
    expect("Install Kunai, put it on your PATH, install mpv, run setup, and finish").toContain(
      lastWord,
    );
  });

  test("the ellipsis never follows a comma", () => {
    const clipped = clipLine("alpha beta, gamma delta epsilon", 14);
    expect(clipped).not.toContain(",…");
  });

  test("collapses whitespace before measuring", () => {
    expect(clipLine("a\n\n b\t c", 20)).toBe("a b c");
  });
});

describe("share presentation is shared with the landing page", () => {
  const ref = {
    kind: "series",
    title: "Frieren",
    anchor: { by: "catalog", ns: "anilist", id: "154587" },
    season: 1,
    episode: 4,
  } as const;

  test("a round-tripped code presents the same title and position", () => {
    const code = encodePlaybackTargetShortCode(ref);
    expect(code).not.toBeNull();
    if (!code) return;

    const decoded = decodePlaybackTargetWebCode(code);
    expect(decoded).not.toBeNull();
    if (!decoded) return;

    expect(titleFor(decoded.ref)).toBe("Frieren");
    expect(positionFor(decoded.ref)).toBe("Season 1, episode 4");
  });

  test("a damaged code decodes to null so the card can fall back", () => {
    expect(decodePlaybackTargetWebCode("not-a-real-code")).toBeNull();
  });

  test("says the second a link opens at, and stays quiet when it names none", () => {
    expect(startFor({ ...ref, startSeconds: 83 })).toBe("from 1:23");
    expect(startFor({ ...ref, startSeconds: 3725 })).toBe("from 1:02:05");
    expect(startFor({ ...ref, startSeconds: 0 })).toBe("from the start");
    expect(startFor(ref)).toBeNull();
  });
});

describe("headlineSize", () => {
  test("even the widest letters stay inside the card", () => {
    // The display face sets W at 0.75 em; the card has 1072 px for text.
    for (const length of [1, 4, 10, 13, 17, 22]) {
      expect(headlineSize(["W".repeat(length)], 1072) * 0.75 * length).toBeLessThanOrEqual(1072);
    }
  });

  test("the longest line sets the size, and a short title is not shrunk", () => {
    expect(headlineSize(["Dune"], 1072)).toBe(168);
    expect(headlineSize(["Dune", "Attack on Titan The"], 1072)).toBe(
      headlineSize(["Attack on Titan The"], 1072),
    );
    expect(headlineSize(["Attack on Titan The"], 1072)).toBeLessThan(168);
  });
});

test("each kind of title gets its own picture, small enough for a chat app", async () => {
  const { default: shareCard } = await import("../app/w/[code]/opengraph-image");
  const seen = new Set<string>();
  for (const kind of ["movie", "series", "anime", "video"] as const) {
    const code = encodePlaybackTargetShortCode({
      kind,
      title: "Sintel",
      anchor: { by: "catalog", ns: "tmdb", id: "45745" },
    });
    const card = await shareCard({ params: Promise.resolve({ code: code ?? "" }) });
    const bytes = new Uint8Array(await card.arrayBuffer());
    // WhatsApp leaves out a preview above about 600 KB.
    expect(bytes.length).toBeLessThan(300_000);
    seen.add(Bun.hash(bytes).toString());
  }
  expect(seen.size).toBe(4);
});

test("a card is a JPEG small enough for a chat app to show", async () => {
  // The window seat is the heaviest picture of the set.
  const card = await socialCard({ art: docsArt, headline: ["What went", "wrong?"], line: "Help" });
  const bytes = new Uint8Array(await card.arrayBuffer());
  expect(card.headers.get("content-type")).toBe("image/jpeg");
  expect(bytes.slice(0, 2)).toEqual(new Uint8Array([0xff, 0xd8]));
  expect(bytes.length).toBeLessThan(300_000);
});
