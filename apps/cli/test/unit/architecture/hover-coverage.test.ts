import { expect, test } from "bun:test";
import { join } from "node:path";

const SHELL = join(import.meta.dir, "../../../src/app-shell");
/** Each of these changes how a target looks, or what is selected, under the pointer. */
const ANSWERS_HOVER = /\s(?:lift|feedback|render|onHover)\b/;

/** The opening tags of one component, read past braces so `=>` never ends one. */
function openingTags(source: string, name: string): string[] {
  const tags: string[] = [];
  for (let at = source.indexOf(`<${name}`); at >= 0; at = source.indexOf(`<${name}`, at + 1)) {
    let depth = 0;
    let end = at;
    for (; end < source.length; end += 1) {
      const char = source[end];
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      else if (char === ">" && depth === 0) break;
    }
    tags.push(source.slice(at, end));
  }
  return tags;
}

test("everything that can be clicked answers the pointer", async () => {
  const silent: string[] = [];
  let checked = 0;
  for await (const file of new Bun.Glob("**/*.tsx").scan(SHELL)) {
    // The component itself, whose comment shows how to use it.
    if (file.endsWith("MouseRegions.tsx")) continue;
    const source = await Bun.file(join(SHELL, file)).text();
    for (const tag of openingTags(source, "MouseTarget")) {
      if (!tag.includes("onClick=")) continue;
      checked += 1;
      if (!ANSWERS_HOVER.test(tag)) silent.push(`${file}: ${tag.slice(0, 80)}`);
    }
  }
  expect(silent).toEqual([]);
  expect(checked).toBeGreaterThan(15);
});
