// Before a download starts: what will be saved, and how
//
// Mounted once, with the changes kept here. An earlier version opened a new
// picker after every change, and the poster blinked each time.

import type { Container } from "@/container";
import { isTitleLevelContent } from "@/domain/media/content-kind";
import { formatMediaItemCount, presentMedia } from "@/domain/media/media-presentation";
import type { TitleInfo } from "@/domain/types";
import type {
  DownloadConfirmationProfile,
  DownloadIntentItem,
} from "@/services/download/DownloadIntentService";
import type { MediaKind } from "@kunai/types";
import { Box, Text, useInput } from "ink";
import React, { useState } from "react";

import {
  updateDownloadConfirmationProfile,
  type DownloadConfirmationEditAction,
} from "./download-confirmation-profile";
import { MouseTarget } from "./mouse/MouseRegions";
import { useRowTap } from "./mouse/row-tap";
import { mountRootContent } from "./root-content-state";
import { AUDIO_SETTINGS_OPTIONS, SUBTITLE_SETTINGS_OPTIONS } from "./settings/registry/shared";
import { palette } from "./shell-theme";
import { PosterOutput } from "./SixelPosterPane";
import { StagePage, useStagePageSpace } from "./stage/stage-page";
import { PRESS } from "./stage/stage-parts";
import { STAGE_ROW_MAX, StageGroup, StageMore, StageRow } from "./stage/stage-row";
import { StageTitle } from "./stage/stage-title";
import { stageWindow } from "./stage/stage-window";
import { usePosterPreview } from "./use-poster-preview";

const POSTER_ROWS = 14;
const POSTER_COLS = 20;

export type DownloadConfirmationResult =
  | { readonly type: "confirmed"; readonly profile: DownloadConfirmationProfile }
  | { readonly type: "cancelled" };

type DownloadRow = {
  readonly id: string;
  readonly label: string;
  /** What it is set to now. */
  readonly value?: string;
  readonly run:
    | { readonly kind: "start"; readonly keepAhead: boolean }
    | {
        readonly kind: "change";
        readonly forward: DownloadConfirmationEditAction;
        readonly back: DownloadConfirmationEditAction;
      };
};

function change(
  forward: DownloadConfirmationEditAction,
  back: DownloadConfirmationEditAction = forward,
): DownloadRow["run"] {
  return { kind: "change", forward, back };
}

function optionName(
  options: readonly { readonly value: string; readonly label: string }[],
  value: string,
): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function qualityName(quality: string | undefined): string {
  return quality && quality !== "best" ? quality : "Best available";
}

function downloadRows(
  profile: DownloadConfirmationProfile,
  input: { readonly oneOff: boolean; readonly folder: string; readonly hasPoster: boolean },
): readonly DownloadRow[] {
  const ahead = profile.runwayTarget ?? 1;
  return [
    { id: "start", label: "Download", run: { kind: "start", keepAhead: false } },
    ...(input.oneOff
      ? []
      : [
          {
            id: "start-ahead",
            label: `Download, and keep the next ${ahead === 1 ? "one" : ahead} ready`,
            run: { kind: "start" as const, keepAhead: true },
          },
        ]),
    {
      id: "quality",
      label: "Quality",
      value: qualityName(profile.qualityPreference),
      run: change("cycle-quality"),
    },
    {
      id: "audio",
      label: "Audio",
      value: optionName(AUDIO_SETTINGS_OPTIONS, profile.audioPreference),
      run: change("cycle-audio"),
    },
    {
      id: "subtitles",
      label: "Subtitles",
      value: optionName(SUBTITLE_SETTINGS_OPTIONS, profile.subtitlePreference),
      run: change("cycle-subtitle"),
    },
    ...(input.hasPoster
      ? [
          {
            id: "poster",
            label: "Save the poster",
            value: profile.cacheArtwork ? "Yes" : "No",
            run: change("toggle-artwork"),
          },
        ]
      : []),
    ...(input.folder
      ? [
          {
            id: "folder",
            label: "Save in",
            value: profile.outputDirectory ? input.folder : "Kunai's own folder",
            run: change("toggle-destination"),
          },
        ]
      : []),
    ...(input.oneOff
      ? []
      : [
          {
            id: "ahead",
            label: "Episodes to keep ready",
            value: String(ahead),
            run: change("increase-runway", "decrease-runway"),
          },
          {
            id: "cleanup",
            label: "After you watch it",
            value:
              profile.cleanupPolicy.mode === "cleanup-watched"
                ? `Offer to delete after ${profile.cleanupPolicy.graceDays} days`
                : "Keep the last one",
            run: change("toggle-cleanup"),
          },
        ]),
  ];
}

export function DownloadConfirmationContent({
  title,
  mediaKind,
  items,
  initialProfile,
  container,
  onFinish,
}: {
  readonly title: TitleInfo;
  readonly mediaKind: MediaKind;
  readonly items: readonly DownloadIntentItem[];
  readonly initialProfile: DownloadConfirmationProfile;
  readonly container: Container;
  readonly onFinish: (result: DownloadConfirmationResult) => void;
}): React.ReactElement {
  const [draft, setDraft] = useState(initialProfile);
  const [cursor, setCursor] = useState(0);
  const space = useStagePageSpace();
  const tapRow = useRowTap<string>();
  const folder = container.config.downloadPath.trim();
  const rows = downloadRows(draft, {
    oneOff: isTitleLevelContent(mediaKind, title.type),
    folder,
    hasPoster: Boolean(title.posterUrl),
  });
  const at = Math.min(cursor, rows.length - 1);
  const focused = rows[at];

  // Keyed on the title alone, so a change to a row never reloads the picture.
  const showPoster = space.split && space.rows >= POSTER_ROWS + 5;
  const { poster } = usePosterPreview(title.posterUrl, {
    rows: POSTER_ROWS,
    cols: POSTER_COLS,
    enabled: showPoster && Boolean(title.posterUrl),
    variant: "preview",
    placementSlot: "overlay-picker",
  });

  const first = items[0];
  const presentation = presentMedia({
    title: title.name,
    mediaKind,
    season: first?.kind === "episode" ? first.episode.season : undefined,
    episode: first?.kind === "episode" ? first.episode.episode : undefined,
    contentType: title.type,
  });
  const what =
    items.length === 1
      ? (presentation.positionLabel ?? presentation.kindLabel)
      : formatMediaItemCount({ mediaKind, contentType: title.type, count: items.length });

  const run = (row: DownloadRow, step: 1 | -1 = 1) => {
    if (row.run.kind === "start") {
      if (step === 1) {
        onFinish({
          type: "confirmed",
          profile: { ...draft, enrollKeepWatchingOffline: row.run.keepAhead },
        });
      }
      return;
    }
    const action = step === 1 ? row.run.forward : row.run.back;
    setDraft((current) =>
      updateDownloadConfirmationProfile(
        current,
        action,
        folder,
        container.config.autoCleanupGraceDays,
        step,
      ),
    );
  };

  const move = (step: 1 | -1) => setCursor((at + step + rows.length) % rows.length);

  useInput((_input, key) => {
    if (key.escape) onFinish({ type: "cancelled" });
    else if (key.upArrow) move(-1);
    else if (key.downArrow) move(1);
    else if (!focused) return;
    else if (key.return) run(focused);
    else if ((key.leftArrow || key.rightArrow) && focused.run.kind === "change") {
      run(focused, key.leftArrow ? -1 : 1);
    }
  });

  const width = Math.min(space.split ? space.listWidth : space.width, STAGE_ROW_MAX);
  const firstSetting = rows.findIndex((row) => row.run.kind === "change");
  const listRows = space.split ? space.rows : Math.max(3, space.rows - 2);
  const view = stageWindow(
    rows.map((_row, index) => (index === firstSetting ? 3 : 1)),
    at,
    listRows,
  );
  const changing = focused?.run.kind === "change";

  return (
    <StagePage
      name={space.split ? "Download" : `Download ${presentation.title}`}
      aside={space.split ? undefined : what}
      space={space}
      keys={[
        { key: "Enter", label: changing ? "change" : "download", press: PRESS.enter },
        ...(changing ? [{ key: "←→", label: "back or forward" }] : []),
        { key: "Esc", label: "back", press: PRESS.escape },
      ]}
    >
      <Box justifyContent="space-between" overflow="hidden" flexShrink={0}>
        <Box flexDirection="column" width={width} flexShrink={0}>
          {rows.slice(view.start, view.end).map((row, offset) => {
            const index = view.start + offset;
            return (
              <React.Fragment key={row.id}>
                {index === firstSetting ? (
                  <StageGroup name="How to save it" first={offset === 0} />
                ) : null}
                <MouseTarget
                  id={`download-confirm:${row.id}`}
                  lift
                  flexShrink={0}
                  onClick={() => {
                    if (tapRow(row.id, index === at) === "activate") run(row);
                    else setCursor(index);
                  }}
                  onWheel={(direction) => move(direction === "up" ? -1 : 1)}
                >
                  <StageRow
                    selected={index === at}
                    width={width}
                    label={row.label}
                    end={row.value}
                    endColor={palette.text}
                  />
                </MouseTarget>
              </React.Fragment>
            );
          })}
          <StageMore above={view.start} below={rows.length - view.end} />
        </Box>
        {space.split ? (
          <Box flexDirection="column" width={space.sideWidth} flexShrink={0}>
            {showPoster && poster.kind !== "none" ? (
              <Box marginBottom={1}>
                <PosterOutput poster={poster} />
              </Box>
            ) : null}
            <StageTitle title={presentation.title} width={space.sideWidth} />
            <Text color={palette.textDim}>{what}</Text>
          </Box>
        ) : null}
      </Box>
    </StagePage>
  );
}

/**
 * Mount the confirmation exactly once and resolve with the confirmed profile,
 * or null when the user backs out.
 */
export async function openDownloadConfirmationShell(input: {
  readonly title: TitleInfo;
  readonly mediaKind: MediaKind;
  readonly items: readonly DownloadIntentItem[];
  readonly initialProfile: DownloadConfirmationProfile;
  readonly container: Container;
}): Promise<DownloadConfirmationProfile | null> {
  const session = mountRootContent<DownloadConfirmationResult>({
    kind: "picker",
    renderContent: (finish) => (
      <DownloadConfirmationContent
        title={input.title}
        mediaKind={input.mediaKind}
        items={input.items}
        initialProfile={input.initialProfile}
        container={input.container}
        onFinish={finish}
      />
    ),
    fallbackValue: { type: "cancelled" },
  });

  const result = await session.result;
  return result.type === "confirmed" ? result.profile : null;
}
