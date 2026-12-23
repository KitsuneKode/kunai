import { docs } from "@/.source/server";
import { IconBook2, IconTool } from "@tabler/icons-react";
import { loader } from "fumadocs-core/source";
import type { StaticSource } from "fumadocs-core/source";
import { createElement } from "react";

type GeneratedSource = ReturnType<typeof docs.toFumadocsSource>;
type PageDataOf<F> = F extends { type: "page"; data: infer D } ? D : never;
type MetaDataOf<F> = F extends { type: "meta"; data: infer D } ? D : never;
type DocsSourceConfig = {
  pageData: PageDataOf<GeneratedSource["files"][number]>;
  metaData: MetaDataOf<GeneratedSource["files"][number]>;
};

// The names the `icon` field of a docs meta.json may use.
const SECTION_ICONS = new Map([
  ["BookOpen", IconBook2],
  ["Wrench", IconTool],
]);

function sectionIcon(name: string | undefined) {
  if (name === undefined) return undefined;
  const Icon = SECTION_ICONS.get(name);
  if (!Icon) throw new Error(`Unknown docs icon "${name}". Add it to SECTION_ICONS.`);
  return createElement(Icon);
}

export const source = loader({
  baseUrl: "/docs",
  // SAFETY: `docs.toFumadocsSource()` is typed against fumadocs-mdx's nested
  // copy of fumadocs-core; bun's isolated install gives this app a nominally
  // distinct copy, so `loader`'s `infer` cannot recover the page-data shape
  // across the boundary and `page.data` collapses to bare `PageData`.
  // Re-anchor the same runtime object to this workspace's `StaticSource`
  // declaration.
  source: docs.toFumadocsSource() as StaticSource<DocsSourceConfig>,
  icon: sectionIcon,
});
