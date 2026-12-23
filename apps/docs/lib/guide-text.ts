import { codeMetadata } from "@/lib/code-metadata";

import { getDocHubGroup } from "./doc-hub";
import { NATIVE_INSTALL_PS1, NATIVE_INSTALL_SH } from "./install-commands";
import { docsCanonicalUrl } from "./site";

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) =>
    `| ${cells.map((cell) => cell.replaceAll("|", "\\|").replace(/\s+/g, " ").trim()).join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n");
}

const flags = () =>
  table(
    ["Flag", "What it does"],
    codeMetadata.cliOptions.map(({ short, long, description }) => [
      `\`${[short, long].filter(Boolean).join(", ")}\``,
      description,
    ]),
  );
const commands = () =>
  table(
    ["Command", "What it does"],
    codeMetadata.commands.map(({ id, aliases, description }) => [
      `\`/${aliases[0] ?? id}\``,
      description,
    ]),
  );
const keys = () =>
  table(
    ["Key", "Where", "What it does"],
    codeMetadata.shortcuts.map((shortcut) => [
      `\`${shortcut.keys}\``,
      shortcut.scope,
      shortcut.label,
    ]),
  );
const sources = () =>
  table(
    ["Source", "Plays"],
    codeMetadata.providers.map(({ displayName, mediaKinds }) => [
      displayName,
      mediaKinds.join(", "),
    ]),
  );

const systems = () =>
  table(
    ["System", "Support"],
    codeMetadata.releaseTargets.map((target) => [target.id, target.supportTier]),
  );
const steps = () =>
  [
    `1. Install Kunai. On Linux and macOS, run \`${NATIVE_INSTALL_SH}\`. In Windows PowerShell, run \`${NATIVE_INSTALL_PS1}\`.`,
    "2. Check that you have mpv or VLC. YouTube uses mpv and also needs yt-dlp.",
    "3. In a new terminal, type `kunai` and press Enter.",
  ].join("\n");
const guides = (tag: string) => {
  const group = getDocHubGroup(tag.match(/group="([^"]+)"/)?.[1] ?? "");
  if (!group) return "";
  const lines = group.items.map(
    ({ title, href, description }) => `- [${title}](${docsCanonicalUrl(href)}): ${description}`,
  );
  return [`## ${group.title}`, "", ...lines].join("\n");
};

/** What the site builds from the code. In the file it is only a tag. */
const BUILT = new Map<string, (tag: string) => string>([
  ["CliFlagsTable", flags],
  ["CommandReference", commands],
  ["ShortcutTable", keys],
  ["ProviderTable", sources],
  ["PlatformSupportTable", systems],
  ["QuickStartSteps", steps],
  ["DocSectionCards", guides],
]);

/** A guide as plain Markdown: tables written out, and the page furniture gone. */
export function guideText(mdx: string): string {
  return (
    mdx
      .replace(/^---\n[\s\S]*?\n---\n/, "")
      // Commands in code blocks may hold anything, so only prose is touched.
      .split(/(^```[\s\S]*?^```$)/m)
      .map((part) => (part.startsWith("```") ? part : proseText(part)))
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

function proseText(part: string): string {
  return part
    .replace(/^import .*$/gm, "")
    .replace(/<a id="[^"]*"><\/a>/g, "")
    .replace(/<([A-Z]\w*)\b[^>]*?\/>/g, (tag, name: string) => BUILT.get(name)?.(tag) ?? "")
    .replace(/<[A-Z]\w*\b[^>]*?\btitle="([^"]*)"[^>]*>/g, "**$1**")
    .replace(/<\/?[A-Z]\w*\b[^>]*>/g, "");
}
