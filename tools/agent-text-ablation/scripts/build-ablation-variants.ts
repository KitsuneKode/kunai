#!/usr/bin/env bun
/**
 * Derives the three AGENTS.md variants from the root AGENTS.md:
 *
 *   A  full         — verbatim
 *   B  domain-only  — hazards, non-negotiables, seams, commands, user data (~120 lines)
 *   C  minimal      — bold lead of each rule plus the finish-line commands (~45 lines)
 *
 * Variants are derived, never hand-edited, so the only difference between arms
 * is which sections survive. A heading that disappears from AGENTS.md fails the
 * build instead of silently shrinking an arm.
 *
 * Usage:
 *   bun tools/agent-text-ablation/scripts/build-ablation-variants.ts          # write variants/
 *   bun tools/agent-text-ablation/scripts/build-ablation-variants.ts --check  # fail if stale
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { fail, parseFlags, REPO_ROOT, VARIANT_IDS, VARIANTS_DIR, type VariantId } from "./layout";

type Section = { readonly heading: string; readonly body: readonly string[] };
type SplitDocument = {
  readonly preamble: readonly string[];
  readonly sections: readonly Section[];
};
type Mode = "full" | "leads" | "prose";
type SectionPick = readonly [heading: string, mode: Mode];
type DerivedVariant = Exclude<VariantId, "A">;

const HAZARDS = "The four ways to hurt yourself";
const NON_NEGOTIABLES = "Non-negotiables";
const SEAMS = "Hit every seam";
const COMMANDS = "Commands";
const USER_DATA = "User data";

const PLANS = {
  B: [
    [HAZARDS, "full"],
    [NON_NEGOTIABLES, "full"],
    [SEAMS, "full"],
    [COMMANDS, "full"],
    [USER_DATA, "full"],
  ],
  C: [
    [HAZARDS, "leads"],
    [NON_NEGOTIABLES, "leads"],
    [SEAMS, "leads"],
    [COMMANDS, "prose"],
  ],
} satisfies Record<DerivedVariant, readonly SectionPick[]>;

function splitSections(text: string): SplitDocument {
  const preamble: string[] = [];
  const sections: { heading: string; body: string[] }[] = [];
  let inFence = false;
  for (const line of text.replace(/\n+$/, "").split("\n")) {
    if (line.startsWith("```")) inFence = !inFence;
    if (!inFence && line.startsWith("## ")) {
      sections.push({ heading: line.slice(3).trim(), body: [] });
      continue;
    }
    const current = sections.at(-1);
    if (current) current.body.push(line);
    else preamble.push(line);
  }
  return { preamble, sections };
}

const LIST_ITEM = /^(-|\d+\.)\s+(.*)$/;

/** Each top-level list item reduced to its bold lead; prose paragraphs dropped. */
function leads(body: readonly string[]): string[] {
  const items: { marker: string; text: string }[] = [];
  let open: { marker: string; text: string } | undefined;
  for (const line of body) {
    const item = LIST_ITEM.exec(line);
    if (item) {
      open = { marker: item[1] ?? "-", text: item[2] ?? "" };
      items.push(open);
    } else if (open && /^\s+\S/.test(line)) {
      open.text += ` ${line.trim()}`;
    } else if (line.trim() !== "") {
      open = undefined;
    }
  }
  return items.map(({ marker, text }) => {
    const close = text.startsWith("**") ? text.indexOf("**", 2) : -1;
    const lead = close === -1 ? (text.split(/(?<=\.)\s/)[0] ?? text) : text.slice(0, close + 2);
    return `${marker} ${lead}`;
  });
}

/** Body without fenced code blocks. */
function prose(body: readonly string[]): string[] {
  const out: string[] = [];
  let inFence = false;
  for (const line of body) {
    if (line.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) out.push(line);
  }
  return out;
}

function trimBlank(lines: readonly string[]): string[] {
  const out = [...lines];
  while (out[0]?.trim() === "") out.shift();
  while (out.at(-1)?.trim() === "") out.pop();
  return out.filter((line, i) => !(line.trim() === "" && out[i - 1]?.trim() === ""));
}

function render(source: string, picks: readonly SectionPick[]): string {
  const { preamble, sections } = splitSections(source);
  const blocks = [trimBlank(preamble).join("\n")];
  for (const [heading, mode] of picks) {
    const section = sections.find((candidate) => candidate.heading === heading);
    if (!section) fail(`AGENTS.md has no "## ${heading}" section — update PLANS in this script.`);
    const body =
      mode === "leads"
        ? leads(section.body)
        : mode === "prose"
          ? prose(section.body)
          : section.body;
    blocks.push([`## ${heading}`, "", ...trimBlank(body)].join("\n"));
  }
  return `${blocks.join("\n\n")}\n`;
}

export function buildVariants(source: string): Map<VariantId, string> {
  return new Map<VariantId, string>([
    ["A", source.endsWith("\n") ? source : `${source}\n`],
    ["B", render(source, PLANS.B)],
    ["C", render(source, PLANS.C)],
  ]);
}

if (import.meta.main) {
  const check = parseFlags(Bun.argv.slice(2)).has("check");
  const variants = buildVariants(readFileSync(join(REPO_ROOT, "AGENTS.md"), "utf8"));
  mkdirSync(VARIANTS_DIR, { recursive: true });

  const stale: string[] = [];
  for (const id of VARIANT_IDS) {
    const text = variants.get(id) ?? "";
    const path = join(VARIANTS_DIR, `${id}.md`);
    const lines = text.split("\n").length - 1;
    if (check) {
      if (!existsSync(path) || readFileSync(path, "utf8") !== text) stale.push(id);
      continue;
    }
    await Bun.write(path, text);
    console.log(`${relative(REPO_ROOT, path)}  ${lines} lines  ${Buffer.byteLength(text)} bytes`);
  }

  if (stale.length > 0) {
    fail(`Variants out of date with AGENTS.md: ${stale.join(", ")}. Re-run without --check.`);
  }
  if (check) console.log("variants match AGENTS.md");
}
