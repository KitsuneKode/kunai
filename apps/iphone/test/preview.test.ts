import { expect, test } from "bun:test";
import { join } from "node:path";

import { previewFile } from "../scripts/preview";

test("Scriptable can read the preview envelope and recover the isolated host and exact page", async () => {
  const host = await Bun.file(join(import.meta.dir, "../src/host/Kunai.js")).text();
  const page = '<html lang="en">\n<script>const name="春"</script></html>';
  const { script, ...metadata } = JSON.parse(previewFile(host, page));
  expect(metadata).toEqual({
    name: "Kunai Preview",
    always_run_in_app: true,
    icon: { color: "pink", glyph: "play-circle" },
    share_sheet_inputs: [],
  });
  expect(script).toContain('documentsDirectory(), "kunai-preview"');
  expect(script).toContain('loadHTML(previewPage(), "https://preview.kunai.invalid/")');
  expect(script).not.toMatch(/iphone-page|module\.filename|update\(/);
  expect(script).toContain("return " + JSON.stringify(page) + " }");
});
