import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";

import HelpPage from "../app/help/page";
import { codeMetadata } from "../lib/code-metadata";
import { helpSymptoms } from "../lib/help-content";

const TROUBLESHOOTING = fs.readFileSync(
  path.resolve(import.meta.dir, "../../../docs/users/troubleshooting.mdx"),
  "utf-8",
);
const headingIds = new Set(
  [...TROUBLESHOOTING.matchAll(/^#{2,3} (.+)$/gm)].map((match) =>
    match[1]!
      .toLowerCase()
      .replace(/[^a-z0-9 -]/g, "")
      .replace(/ /g, "-"),
  ),
);

describe("help page", () => {
  const html = renderToStaticMarkup(<HelpPage />);

  test("every slash command it gives is one Kunai has", () => {
    const known = new Set(codeMetadata.commands.flatMap((command) => command.aliases));
    const slash = helpSymptoms
      .flatMap((symptom) => symptom.fixes)
      .filter((fix) => fix.press.startsWith("/"));
    expect(slash.length).toBeGreaterThan(3);
    for (const fix of slash) expect(known.has(fix.press.slice(1)), fix.press).toBe(true);
  });

  test("links into the troubleshooting guide land on a heading that exists", () => {
    for (const { more } of helpSymptoms) {
      const [page, hash] = more.href.split("#");
      if (page === "/docs/users/troubleshooting") expect(headingIds.has(hash!), hash).toBe(true);
    }
  });

  test("each symptom can be linked to and is served with its answer", () => {
    for (const symptom of helpSymptoms) {
      expect(html).toContain(`id="${symptom.id}"`);
      for (const fix of symptom.fixes) expect(html).toContain(fix.press);
    }
  });
});
