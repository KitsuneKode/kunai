import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const STYLES = path.resolve(import.meta.dir, "../app/styles");
const tokensCss = fs.readFileSync(path.join(STYLES, "tokens.css"), "utf-8");

/** A token in both looks, light first. A plain color is the same in each. */
function looks(name: string): readonly [string, string] {
  const value = tokensCss.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? "";
  const colors = value.match(/#[0-9a-fA-F]{6}/g) ?? [];
  const light = colors[0];
  if (!light) throw new Error(`${name} is not a hex color in tokens.css`);
  return [light, colors[1] ?? light];
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const c = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function ratio(a: string, b: string): number {
  const [first, second] = [luminance(a), luminance(b)];
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

const SURFACES = [
  "--color-fd-background",
  "--color-fd-card",
  "--color-fd-popover",
  "--color-fd-muted",
] as const;

/** The weakest contrast of one token on another across both looks. */
function weakest(front: string, back: string): number {
  const [frontLight, frontDark] = looks(front);
  const [backLight, backDark] = looks(back);
  return Math.min(ratio(frontLight, backLight), ratio(frontDark, backDark));
}

describe("contrast in the light and the dark look", () => {
  const TEXT = [
    "--color-fd-foreground",
    "--color-fd-muted-foreground",
    "--color-fd-primary",
    "--kunai-ok",
    "--kunai-warning",
    "--kunai-danger",
    "--kunai-info",
  ] as const;

  test.each(TEXT)("%s reads at 4.5:1 on every surface", (text) => {
    for (const surface of SURFACES) {
      expect(weakest(text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("control borders are a 3:1 edge on every surface", () => {
    for (const surface of SURFACES) {
      expect(weakest("--kunai-line-control", surface), surface).toBeGreaterThanOrEqual(3);
    }
  });

  test("ink reads on all four colors, and the colors read on ink", () => {
    for (const field of ["--films", "--series", "--anime", "--youtube", "--rose"]) {
      expect(ratio(looks("--ink")[0], looks(field)[0]), field).toBeGreaterThanOrEqual(7);
    }
  });

  test("each color has a step that reads as text in both looks", () => {
    const steps = [...tokensCss.matchAll(/--world-text: light-dark\((#\w{6}), (#\w{6})\)/g)];
    expect(steps).toHaveLength(4);
    const [light, dark] = looks("--color-fd-background");
    for (const [, onLight, onDark] of steps) {
      expect(ratio(onLight!, light), onLight).toBeGreaterThanOrEqual(4.5);
      expect(ratio(onDark!, dark), onDark).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("`border-input` resolves to the control border, not the decorative divider", () => {
    const global = fs.readFileSync(path.resolve(STYLES, "../global.css"), "utf-8");
    expect(global).toMatch(/--color-input:\s*var\(--kunai-line-control\)/);
  });
});

describe("type scale", () => {
  test("the smallest step is 13px", () => {
    expect(tokensCss).toContain("--kunai-text-caption: 0.8125rem");
  });

  test("weights come from the four-name scale", () => {
    const css = fs
      .readdirSync(STYLES)
      .map((file) => fs.readFileSync(path.join(STYLES, file), "utf-8"))
      .join("\n");
    expect(css).not.toMatch(/font-weight:\s*\d/);
  });
});
