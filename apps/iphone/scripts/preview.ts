/** A standalone, local Scriptable import. Never fetches updates or opens the released library. */
import { join } from "node:path";

export function previewFile(host: string, page: string): string {
  const preview = host
    .replace(
      /\/\/ Kunai for iPhone[\s\S]*?(?=const files = FileManager.local)/,
      "// Local preview. No automatic updates. Uses its own library.\n",
    )
    .replace('documentsDirectory(), "kunai"', 'documentsDirectory(), "kunai-preview"')
    .replace(/async function download[\s\S]*?(?=function onPoster)/, "")
    .replace(
      'if (!files.fileExists(at("page.html")) && !files.fileExists(at("page.html.new"))) await update();',
      "",
    )
    .replace('kept("page.html").toRawString()', "previewPage()")
    .replace("https://kunai.invalid/", "https://preview.kunai.invalid/")
    .replace(/ *\/\/ Ready for the next start[^\n]*\n *await update\(\).+/, "");
  if (
    !preview.includes('documentsDirectory(), "kunai-preview"') ||
    !preview.includes('loadHTML(previewPage(), "https://preview.kunai.invalid/")') ||
    /update\(|iphone-page|module.filename|page\.html/.test(preview)
  )
    throw new Error("Host changed. Check preview isolation before importing.");
  // Match the import envelope served by the site's Kunai.scriptable route.
  return JSON.stringify({
    always_run_in_app: true,
    icon: { color: "pink", glyph: "play-circle" },
    name: "Kunai Preview",
    script: preview + "\nfunction previewPage() { return " + JSON.stringify(page) + " }\n",
    share_sheet_inputs: [],
  });
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const host = await Bun.file(join(root, "src/host/Kunai.js")).text();
  const page = await Bun.file(join(root, "dist/page.html")).text();
  const path = join(root, "dist/Kunai Preview.scriptable");
  await Bun.write(path, previewFile(host, page));
  console.log(path);
}
