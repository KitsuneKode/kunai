import { expect, test } from "bun:test";

import { buildDetailsSheet } from "@/app-shell/details-sheet.model";
import { detailsLayout, StageDetails } from "@/app-shell/stage/stage-details";
import { detailsSheetContextFor } from "@/app/search/details-sheet-context";
import React from "react";

import { captureFrame } from "../../harness/render-capture";

const progress = (updatedAt: string, episode: number, positionSeconds: number) => ({
  titleId: "tmdb:1",
  season: 1,
  episode,
  positionSeconds,
  durationSeconds: 1200,
  completed: false,
  providerId: "vidking",
  updatedAt,
});

// Neon features review #4: the sheet always got `history: null,
// availability: null`, so "Your progress" and "Where" never rendered.
test("the details sheet shows your latest progress and where the title is available", () => {
  const context = detailsSheetContextFor(
    // SAFETY: the builder reads only listByTitleIdentity and listCompleted.
    {
      historyRepository: {
        listByTitleIdentity: () => [
          { ...progress("2026-01-01T00:00:00.000Z", 3, 1200), completed: true },
          progress("2026-01-02T00:00:00.000Z", 4, 504),
        ],
      },
      downloadService: { listCompleted: () => [{ titleId: "tmdb:1" }] },
      providerRegistry: {
        get: (id: string) => (id === "vidking" ? { metadata: { name: "VidKing" } } : undefined),
      },
    } as never,
    { id: "tmdb:1", type: "series", title: "Show" },
  );

  expect(context.history).toMatchObject({ season: 1, episode: 4, positionSeconds: 504 });
  expect(context.seen).toEqual([
    { season: 1, episode: 3, done: true },
    { season: 1, episode: 4, done: false },
  ]);
  expect(context.availability).toEqual({ providers: ["VidKing"], offline: true, subs: [] });

  const frame = captureFrame(
    <StageDetails
      sheet={buildDetailsSheet({
        seed: { title: "Show", type: "series" },
        detail: null,
        ...context,
      })}
      actions={[{ id: "play", label: "Play" }]}
      selected={0}
      layout={detailsLayout({ art: undefined, width: 90, rows: 30, episodes: false })}
      episodes={null}
      active
      onRun={() => {}}
      onEpisode={() => {}}
    />,
    { columns: 100 },
  );
  expect(frame).toContain("Episode 4, 42%");
  expect(frame).toContain("VidKing");
  expect(frame).toContain("downloaded");
});

test("a title you have never touched has no local context", () => {
  const context = detailsSheetContextFor(
    // SAFETY: the builder reads only listByTitleIdentity and listCompleted.
    {
      historyRepository: { listByTitleIdentity: () => [] },
      downloadService: { listCompleted: () => [] },
      providerRegistry: { get: () => undefined },
    } as never,
    { id: "tmdb:2", type: "series", title: "Show" },
  );
  expect(context).toMatchObject({ history: null, availability: null, seen: [] });
});
