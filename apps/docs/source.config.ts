import path from "node:path";

import { pageSchema } from "fumadocs-core/source/schema";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";
import lastModified from "fumadocs-mdx/plugins/last-modified";
import { z } from "zod";

import { createDocLastModified } from "./scripts/doc-last-modified";

let readLastModified: ReturnType<typeof createDocLastModified> | undefined;
async function lastModifiedFromHistory(file: string) {
  readLastModified ??= createDocLastModified(path.resolve(process.cwd(), "../.."));
  return readLastModified(file);
}

export const docs = defineDocs({
  dir: "../../docs",
  docs: {
    schema: pageSchema.extend({
      /** What a results page shows, when people search in other words than the page's title. */
      searchTitle: z.string().optional(),
      status: z.string().optional(),
    }),
    files: ["index.mdx", "users/**/*.{md,mdx}", "developer/**/*.{md,mdx}"],
  },
  meta: {
    files: ["meta.json", "users/meta.json", "developer/meta.json"],
  },
});

export default defineConfig({
  plugins: [lastModified({ versionControl: lastModifiedFromHistory })],
});
