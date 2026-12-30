/** Builds `dist/page.html`: Kunai, its sources, SQLite and the player in one page. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import { pageHtml, phoneStyle } from "../../cli/src/app/serve/web/page.ts";

const root = join(import.meta.dir, "..");
const repo = join(root, "../..");
const standIn = (name: string) => join(root, "src/page/stand-ins", `${name}.ts`);

const STAND_INS: Readonly<Record<string, string>> = {
  "bun:sqlite": standIn("sqlite"),
  "node:child_process": standIn("system"),
  "node:crypto": standIn("crypto"),
  "node:dns/promises": standIn("system"),
  "node:fs": standIn("fs"),
  "node:fs/promises": standIn("fs-promises"),
  "node:http": standIn("system"),
  "node:https": standIn("system"),
  "node:net": standIn("system"),
  "node:os": standIn("system"),
  "node:path": standIn("path"),
  "node:zlib": standIn("system"),
};

const built = await Bun.build({
  entrypoints: [join(root, "src/page/main.ts")],
  target: "browser",
  format: "esm",
  minify: process.env.KUNAI_PAGE_READABLE !== "1",
  throw: false,
  define: { "process.env.DEV": '"false"', "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "phone-stand-ins",
      setup(build) {
        build.onResolve({ filter: /^(node:|bun:)/ }, ({ path }) => {
          const path_ = STAND_INS[path];
          return path_ ? { path: path_ } : undefined;
        });
        // Its Node half is behind a check that a browser never passes.
        build.onResolve({ filter: /^(fs|crypto|path)$/ }, ({ path, importer }) =>
          importer.includes("sql.js") ? { path, external: true } : undefined,
        );
      },
    },
  ],
});
for (const log of built.logs) console.error(String(log));
const script = built.outputs[0];
if (!built.success || !script) throw new Error("the page did not build");

const home = await Bun.build({
  entrypoints: [join(root, "src/page/home.ts")],
  target: "browser",
  format: "iife",
  minify: true,
});
const shell = home.outputs[0];
if (!shell) throw new Error("The Home screen did not build");
const filePlayer = await Bun.build({
  entrypoints: [join(root, "src/page/plain-file.ts")],
  target: "browser",
  format: "esm",
  minify: true,
});
const file = filePlayer.outputs[0];
if (!file) throw new Error("The file player did not build");
const hls = await Bun.file(Bun.resolveSync("hls.js/dist/hls.min.mjs", root)).bytes();
const packed = (id: string, bytes: Uint8Array) =>
  `<script id="${id}" type="application/octet-stream">${gzipSync(bytes, { level: 9 }).toString("base64")}</script>\n`;
const players =
  packed("hls-player", hls) + packed("file-player", new Uint8Array(await file.arrayBuffer()));

const style = phoneStyle(await Bun.file(join(repo, "apps/cli/src/app/serve/web/style.css")).text());
const sqlite = await Bun.file(Bun.resolveSync("sql.js/dist/sql-wasm.wasm", root)).bytes();
/** A script inside a page ends at the first closing tag, wherever it stands. */
const early = (await shell.text()).replaceAll("</script", "<\\/script");
const inline = (await script.text()).replaceAll("</script", "<\\/script");

const page = pageHtml
  .replace('<link rel="stylesheet" href="/style.css">', () => `<style>${style}</style>`)
  .replace(
    '<script src="/app.js" type="module"></script>',
    () =>
      `<script>${early}</script>\n` +
      packed("sqlite", sqlite) +
      players +
      `<script type="module">${inline}</script>`,
  )
  .replace(
    '<main id="view" tabindex="-1"></main>',
    '<main id="view" tabindex="-1"><header class="brand" role="status"><strong><span class="kanna"></span>Kunai</strong><span class="dim">Starting…</span></header></main>',
  )
  .replace("<title>", '<meta name="referrer" content="no-referrer">\n<title>');

await mkdir(join(root, "dist"), { recursive: true });
await Bun.write(join(root, "dist/page.html"), page);
const host = await Promise.all(
  ["Kunai.js", "signature.min.js"].map((name) => Bun.file(join(root, "src/host", name)).text()),
);
await Bun.write(join(root, "dist/Kunai.js"), host.join("\n"));
/** Only copies from before signed updates still read this one. */
const contents = page + host.join("\n");
await Bun.write(
  join(root, "dist/version.txt"),
  new Bun.CryptoHasher("sha256").update(contents).digest("hex"),
);
const megabytes = (size: number) => `${(size / 1e6).toFixed(2)} MB`;
console.log(
  `page.html ${megabytes(Buffer.byteLength(page))}, ${megabytes(gzipSync(page).length)} to download ` +
    `(Kunai ${megabytes(script.size)}, SQLite ${megabytes(sqlite.length)})`,
);
