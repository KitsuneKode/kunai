import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";

import HomePageShell from "../app/(home)/home-page-shell";
import { codeMetadata } from "../lib/code-metadata";
import { homeKinds, homeQuestions } from "../lib/home-content";
import { NATIVE_INSTALL_PS1, NATIVE_INSTALL_SH } from "../lib/install-commands";

const PUBLIC = path.resolve(import.meta.dir, "../public");

/** What a crawler, or a visitor with scripts off, is served. */
const html = renderToStaticMarkup(<HomePageShell />);
const text = html.replace(/<[^>]+>/g, " ").toLowerCase();

describe("home page", () => {
  test("has one h1", () => {
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  test("serves both install commands before any script runs", () => {
    expect(html).toContain(NATIVE_INSTALL_SH);
    expect(html).toContain(NATIVE_INSTALL_PS1);
  });

  test("names every kind of thing Kunai plays, and where the video comes from", () => {
    for (const kind of homeKinds) {
      expect(text).toContain(kind.title.toLowerCase());
      expect(html).toContain(`href="${kind.guide}"`);
    }
    expect(text).toContain("third-party");
  });

  test("the lanterns are sources Kunai ships, in the order it asks them", () => {
    const names = [...html.matchAll(/<button[^>]*data-light[^>]*>.*?<\/button>/gs)].map((lantern) =>
      lantern[0].replace(/<[^>]+>/g, " "),
    );
    const order = codeMetadata.providerDefaults.series.order;
    expect(names.length).toBeGreaterThan(3);
    names.forEach((name, at) => {
      const source = codeMetadata.providers.find((provider) => provider.id === order[at]);
      expect(name).toContain(source!.displayName);
    });
  });

  test("says the demo is a demo", () => {
    expect(text).toContain("nothing streams in this demo");
    expect(text).toContain("made up");
  });

  test("answers are in the served page and each links to more", () => {
    for (const item of homeQuestions) {
      expect(text).toContain(item.question.toLowerCase());
      expect(html).toContain(`href="${item.link.href}"`);
    }
  });

  test("every picture and video it asks for exists", () => {
    const files = [...html.matchAll(/(?:src|srcSet|poster)="(\/[^"?]+)"/g)].map(
      (match) => match[1],
    );
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) expect(fs.existsSync(path.join(PUBLIC, file!)), file).toBe(true);
  });

  test("credits the open films it shows", () => {
    expect(html).toContain("CC BY");
  });
});
