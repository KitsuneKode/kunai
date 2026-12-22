// One title, and everything that can be done with it
//
// Actions are buttons on one row instead of letters to remember: arrows pick,
// Enter runs, a click does both. Play is first, so Enter alone still plays.

import { Box, Text } from "ink";
import React from "react";

import type { DetailsSheetModel } from "../details-sheet.model";
import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import type { PosterResult } from "../poster-types";
import { truncateLine, wrapText } from "../shell-text";
import { palette } from "../shell-theme";
import { PosterOutput } from "../SixelPosterPane";
import { StageTitle } from "./stage-title";

export type DetailsActionId = "play" | "watchlist" | "queue" | "download" | "trailer" | "page";

export type DetailsAction = { readonly id: DetailsActionId; readonly label: string };

export function detailsActions(
  sheet: DetailsSheetModel | undefined,
  can: {
    readonly play: boolean;
    readonly watchlist: boolean;
    readonly queue: boolean;
    readonly download: boolean;
    readonly trailer: boolean;
    readonly page: boolean;
  },
): readonly DetailsAction[] {
  const link = sheet?.links.items[0];
  const actions: DetailsAction[] = [];
  if (can.play) actions.push({ id: "play", label: "Play" });
  if (can.watchlist) actions.push({ id: "watchlist", label: "Save" });
  if (can.queue) actions.push({ id: "queue", label: "Queue" });
  if (can.download) actions.push({ id: "download", label: "Download" });
  if (can.trailer && sheet?.trailerUrl) actions.push({ id: "trailer", label: "Trailer" });
  if (can.page && link) actions.push({ id: "page", label: link.label });
  return actions;
}

function ActionRow({
  actions,
  selected,
  active,
  onRun,
}: {
  readonly actions: readonly DetailsAction[];
  readonly selected: number;
  readonly active: boolean;
  readonly onRun: (index: number) => void;
}) {
  const plain = plainModeEnabled();
  return (
    <Box flexWrap="wrap" columnGap={1}>
      {actions.map((action, index) => {
        const on = index === selected;
        return (
          <MouseTarget
            key={action.id}
            id={`details:action:${action.id}`}
            active={active}
            flexShrink={0}
            onClick={() => onRun(index)}
          >
            {plain ? (
              <Text>{on ? `[${action.label}]` : ` ${action.label} `}</Text>
            ) : (
              <Text
                bold={on}
                color={on ? palette.bg : palette.text}
                backgroundColor={on ? palette.accent : palette.surfaceActive}
                inverse={on && palette.accent === ""}
              >
                {on ? ` Enter  ${action.label} ` : ` ${action.label} `}
              </Text>
            )}
          </MouseTarget>
        );
      })}
    </Box>
  );
}

function Fact({
  label,
  value,
  width,
}: {
  readonly label: string;
  readonly value: string | undefined;
  readonly width: number;
}) {
  if (!value) return null;
  return (
    <Box>
      <Box width={11} flexShrink={0}>
        <Text color={palette.muted}>{label}</Text>
      </Box>
      <Text color={palette.text}>{truncateLine(value, Math.max(8, width - 11))}</Text>
    </Box>
  );
}

export function StageDetails({
  sheet,
  actions,
  selected,
  width,
  rows,
  poster,
  active,
  onRun,
}: {
  readonly sheet: DetailsSheetModel;
  readonly actions: readonly DetailsAction[];
  readonly selected: number;
  readonly width: number;
  readonly rows: number;
  /** Artwork beside the words, when it is not already behind them. */
  readonly poster?: PosterResult;
  readonly active: boolean;
  readonly onRun: (index: number) => void;
}) {
  const roomy = rows >= 22;
  const image = poster && poster.kind !== "none" && width >= 76 ? poster : undefined;
  const textWidth = Math.min(image ? width - image.cols - 4 : width, 84);
  const { facts, your } = sheet;
  const seasons = sheet.seasons.items.length;
  return (
    <Box justifyContent="space-between">
      <Box flexDirection="column" width={textWidth} rowGap={roomy ? 1 : 0}>
        <Box flexDirection="column">
          <StageTitle title={sheet.header.title} width={textWidth} size={roomy ? 3 : 2} />
          <Text color={palette.textDim}>
            {truncateLine([sheet.header.metaLine, ...sheet.header.genres].join(" · "), textWidth)}
          </Text>
        </Box>
        <Box flexDirection="column">
          {wrapText(
            sheet.synopsis.loading
              ? plainModeEnabled()
                ? "Loading details..."
                : "Loading details…"
              : sheet.synopsis.text,
            Math.min(64, textWidth),
            roomy ? 5 : 2,
          ).map((line) => (
            <Text key={line} color={palette.text}>
              {line}
            </Text>
          ))}
        </Box>
        <ActionRow actions={actions} selected={selected} active={active} onRun={onRun} />
        {sheet.detailError ? <Text color={palette.dangerText}>{sheet.detailError}</Text> : null}
        <Box flexDirection="column">
          <Fact label="Progress" value={your.progressLabel} width={textWidth} />
          <Fact
            label="Length"
            value={[
              facts.episodes,
              seasons > 1 && !facts.episodes ? `${seasons} seasons` : null,
              facts.runtime,
            ]
              .filter(Boolean)
              .join(", ")}
            width={textWidth}
          />
          <Fact label="Studio" value={facts.studio} width={textWidth} />
          {roomy ? (
            <>
              <Fact label="Cast" value={sheet.cast.names.join(", ")} width={textWidth} />
              <Fact label="Rated" value={facts.contentRating} width={textWidth} />
              <Fact
                label="Sources"
                value={[...your.providers, your.offline ? "downloaded" : ""]
                  .filter(Boolean)
                  .join(", ")}
                width={textWidth}
              />
              <Fact label="Subtitles" value={your.subs.join(", ")} width={textWidth} />
            </>
          ) : null}
        </Box>
      </Box>
      {image ? <PosterOutput poster={image} /> : null}
    </Box>
  );
}
