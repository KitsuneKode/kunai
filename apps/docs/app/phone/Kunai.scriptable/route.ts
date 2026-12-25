import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const dynamic = "force-static";

/** Kunai's iPhone script as the file Scriptable opens with "Add to My Scripts". */
export async function GET(): Promise<Response> {
  const host = join(/* turbopackIgnore: true */ process.cwd(), "../iphone/src/host");
  const parts = ["Kunai.js", "signature.min.js"].map((name) => readFile(join(host, name), "utf8"));
  const file = {
    always_run_in_app: true,
    icon: { color: "pink", glyph: "play-circle" },
    name: "Kunai",
    script: (await Promise.all(parts)).join("\n"),
    share_sheet_inputs: [],
  };
  return new Response(JSON.stringify(file), {
    headers: {
      // Any type Safari knows would open as text and never reach Scriptable.
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="Kunai.scriptable"',
    },
  });
}
