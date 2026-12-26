/** A standalone, local Scriptable import. Never fetches updates or opens the released library. */
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const host = await Bun.file(join(root, "src/host/Kunai.js")).text();
const page = await Bun.file(join(root, "dist/page.html")).text();
const preview = host
  .replace(
    /\/\/ Kunai for iPhone[\s\S]*?(?=const files = FileManager.local)/,
    "// Local preview. No automatic updates. Uses its own library.\n",
  )
  .replace('documentsDirectory(), "kunai"', 'documentsDirectory(), "kunai-preview"')
  .replace(/async function download[\s\S]*?(?=function onPoster)/, "")
  .replace('if (!files.fileExists(at("page.html"))) await update();', "")
  .replace('files.readString(at("page.html"))', "previewPage()")
  .replace("https://kunai.invalid/", "https://preview.kunai.invalid/")
  .replace(/ *\/\/ Ready for the next start[^\n]*\n *await update\(\).+/, "");
if (
  !preview.includes('documentsDirectory(), "kunai-preview"') ||
  !preview.includes('loadHTML(previewPage(), "https://preview.kunai.invalid/")') ||
  /update\(|iphone-page|module.filename|page\.html/.test(preview)
)
  throw new Error("Host changed. Check preview isolation before importing.");
const path = join(root, "dist/Kunai Preview.scriptable");
await Bun.write(
  path,
  preview + "\nfunction previewPage() { return " + JSON.stringify(page) + " }\n",
);
console.log(path);
