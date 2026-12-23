import { describe, expect, test } from "bun:test";

import { SourceLanterns } from "@/components/reference/source-lanterns";
import type { ProviderMetadata } from "@/lib/code-metadata";
import {
  type ProviderStatusFile,
  type ProviderStatusRow,
  sourceLanterns,
} from "@/lib/provider-status";
import { renderToStaticMarkup } from "react-dom/server";

const source = (id: string, lane: "movie" | "anime"): ProviderMetadata => ({
  id,
  displayName: id.toUpperCase(),
  description: `About ${id}`,
  domain: `${id}.test`,
  recommended: false,
  mediaKinds: [lane],
  capabilities: [],
  notes: [],
});

const row = (id: string, change: Partial<ProviderStatusRow> = {}): ProviderStatusRow => ({
  id,
  upstreamHttp: 200,
  upstreamReachable: true,
  resolveStatus: "resolved",
  resolveMs: 1_000,
  qualifiedForDefaultPlayback: true,
  failureCode: null,
  streams: 1,
  qualities: [],
  servers: [],
  audioLanguages: [],
  subtitleLanes: 0,
  effectiveStatus: "healthy",
  note: "an internal note",
  ...change,
});

const checked = (...providers: ProviderStatusRow[]): ProviderStatusFile => ({
  generatedAt: "2026-12-24T00:00:00.000Z",
  schemaVersion: 1,
  defaultAttemptBudgetMs: 12_000,
  providers,
});

describe("source lanterns", () => {
  test("hang quickest first, then the unsteady ones, then the dark ones", () => {
    const sources = ["slow", "gone", "quick", "shy"].map((id) => source(id, "movie"));
    const [films] = sourceLanterns(
      checked(
        row("slow", { resolveMs: 4_000 }),
        row("gone", { effectiveStatus: "dead" }),
        row("quick"),
        row("shy", { effectiveStatus: "blocked" }),
      ),
      sources,
    );
    expect(films?.lanterns.map(({ id, light }) => `${id} ${light}`)).toEqual([
      "quick lit",
      "slow lit",
      "shy low",
      "gone out",
    ]);
    // Only a source that played has a time to show.
    expect(films?.lanterns.map(({ seconds }) => seconds)).toEqual([1, 4, null, null]);
  });

  test("leave out what the check does not cover and what Kunai no longer has", () => {
    const lines = sourceLanterns(checked(row("here"), row("retired")), [
      source("here", "anime"),
      source("brand-new", "anime"),
    ]);
    expect(lines.map(({ name }) => name)).toEqual(["Anime"]);
    expect(lines[0]?.lanterns.map(({ id }) => id)).toEqual(["here"]);
  });

  test("say what a source had in words, never codes or the check's own notes", () => {
    const [films] = sourceLanterns(
      checked(
        row("rich", {
          qualities: ["720p", "2160p", "auto"],
          audioLanguages: ["ja", "en", "not a code"],
          subtitleLanes: 1,
        }),
      ),
      [source("rich", "movie")],
    );
    expect(films?.lanterns[0]?.has).toEqual([
      "Up to 2160p",
      "Audio in Japanese and English",
      "1 subtitle track",
    ]);
    const html = renderToStaticMarkup(<SourceLanterns name="Films" lanterns={films!.lanterns} />);
    expect(html).toContain("Up to 2160p");
    expect(html).not.toContain("internal note");
  });

  test("one lantern takes focus, and the panel tells about it", () => {
    const [films] = sourceLanterns(checked(row("one"), row("two", { effectiveStatus: "dead" })), [
      source("one", "movie"),
      source("two", "movie"),
    ]);
    const html = renderToStaticMarkup(<SourceLanterns name="Films" lanterns={films!.lanterns} />);
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html.match(/tabindex="0"/gi)).toHaveLength(1);
    expect(html).toContain("About one.");
    expect(html).not.toContain("It did not answer.");
  });
});
