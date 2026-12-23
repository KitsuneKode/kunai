// Beside the list: the title in focus and everything it can do
//
// The actions are always on screen, so the keys for them never have to be
// learned. Right arrow steps into them.

import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { sanitizeTerminalText, truncateLine, wrapText } from "../shell-text";
import { contentTintColor, palette } from "../shell-theme";
import { PosterOutput } from "../SixelPosterPane";
import { useStageState } from "../stage/stage-store";
import { StageTitle } from "../stage/stage-title";
import { useTitlePoster } from "../stage/use-stage-artwork";
import { usePosterPreview } from "../use-poster-preview";
import { REMOVE_ACTION, type ListAction, type ListRow } from "./list-model";

const NO_ART = {};

export function ListSide({
  row,
  actions,
  focus,
  width,
  rows,
  artworkBehind,
  online,
  active,
  onRun,
}: {
  readonly row: ListRow;
  readonly actions: readonly ListAction[];
  /** The action in focus, or null while the list has the keys. */
  readonly focus: number | null;
  readonly width: number;
  readonly rows: number;
  readonly artworkBehind: boolean;
  readonly online: boolean;
  readonly active: boolean;
  readonly onRun: (index: number) => void;
}) {
  const plain = plainModeEnabled();
  const { picture } = useStageState();
  const about = (row.about ?? []).flatMap((line) =>
    wrapText(sanitizeTerminalText(line), Math.max(12, Math.min(52, width)), 3),
  );
  const words = 3 + about.length + 1;
  const visible = Math.max(1, Math.min(actions.length, rows - words));
  const start = Math.max(0, Math.min((focus ?? 0) - visible + 1, actions.length - visible));

  // Beside the words only where it cannot go behind them, and only if it fits.
  const posterRows = Math.min(14, rows - words - visible - 1);
  const wantsPoster = !artworkBehind && !plain && posterRows >= 8 && Boolean(row.art);
  const posterUrl = useTitlePoster(wantsPoster && row.art ? row.art : NO_ART, { online });
  const { poster } = usePosterPreview(posterUrl, {
    rows: posterRows,
    cols: Math.round(posterRows * 1.4),
    enabled: wantsPoster && Boolean(posterUrl),
    variant: "detail",
    placementSlot: "browse-preview",
  });

  return (
    <Box
      flexDirection="column"
      width={width}
      flexShrink={0}
      justifyContent={picture ? "flex-end" : "flex-start"}
    >
      {wantsPoster && poster.kind !== "none" ? (
        <Box marginBottom={1}>
          <PosterOutput poster={poster} />
        </Box>
      ) : null}
      <StageTitle title={row.title} width={width} />
      <Text wrap="truncate" color={palette.textDim}>
        {row.kind ? <Text color={contentTintColor(row.kind.tint)}>{row.kind.label}</Text> : null}
        {row.kind && row.part ? "  " : ""}
        {row.part}
      </Text>
      {about.map((text) => (
        <Text key={text} color={palette.text}>
          {text}
        </Text>
      ))}
      <ListActions
        actions={actions}
        focus={focus}
        width={width}
        visible={visible}
        start={start}
        spaced={actions.length + words + 1 <= rows}
        active={active}
        onRun={onRun}
      />
    </Box>
  );
}

export function ListActions({
  actions,
  focus,
  width,
  visible,
  start,
  spaced = false,
  active,
  onRun,
}: {
  readonly actions: readonly ListAction[];
  readonly focus: number | null;
  readonly width: number;
  readonly visible: number;
  readonly start: number;
  readonly spaced?: boolean;
  readonly active: boolean;
  readonly onRun: (index: number) => void;
}) {
  const plain = plainModeEnabled();
  return (
    <Box flexDirection="column" marginTop={1} flexShrink={0}>
      {actions.slice(start, start + visible).map((action, offset) => {
        const index = start + offset;
        const on = index === focus;
        const key =
          index === 0 && focus === null ? "Enter" : action.id === REMOVE_ACTION ? "Del" : undefined;
        const label = truncateLine(action.label, width - 10);
        return (
          <Box key={action.id} flexShrink={0} marginTop={spaced && action.apart ? 1 : 0}>
            <MouseTarget
              id={`list:action:${action.id}`}
              active={active}
              flexShrink={0}
              onClick={() => onRun(index)}
            >
              {plain ? (
                <Text>{`${on ? "> " : "  "}${label}`}</Text>
              ) : (
                <Text>
                  <Text
                    bold={on || (focus === null && index === 0)}
                    color={on ? palette.bg : index === 0 ? palette.text : palette.textDim}
                    backgroundColor={on ? palette.accent : undefined}
                    inverse={on && palette.accent === ""}
                  >
                    {on ? ` ${label} ` : label}
                  </Text>
                  {key ? <Text color={palette.muted}>{`  ${key}`}</Text> : null}
                </Text>
              )}
            </MouseTarget>
          </Box>
        );
      })}
    </Box>
  );
}
