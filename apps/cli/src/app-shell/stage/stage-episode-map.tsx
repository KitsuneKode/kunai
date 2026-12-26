// Every episode of the show, coloured by how it is rated
//
// A filled cell is still to watch, a bare number is behind you, so what is left
// shows at a glance. The words about one episode are the page's own facts block.

import type { ContentKind } from "@/domain/media/content-kind";
import {
  placeOnMap,
  ratingHeat,
  type EpisodeAt,
  type EpisodeMapRow,
} from "@/domain/media/episode-map";
import { wcagContrastRatio } from "@kunai/design";
import { Box, Text, measureElement, type DOMElement } from "ink";
import React, { useRef } from "react";

import { useMouseRegion } from "../mouse/MouseRegions";
import { useRowTap } from "../mouse/row-tap";
import type { MouseEvent } from "../mouse/terminal-mouse";
import { contentTintColor, onAccent, palette, strengthColor } from "../shell-theme";
import type { EpisodeMap } from "./use-episode-map";

/** Behind the number of an episode that is filler or a recap. */
export const FILLER_DOT = "·";

/** Room for "S12↑ " before the first episode, or for the arrow alone. */
export const labelColumns = (manySeasons: boolean) => (manySeasons ? 5 : 2);

function onHeat(fill: string) {
  if (!fill.startsWith("#")) return fill === "" ? {} : { color: fill, inverse: true };
  const light = wcagContrastRatio(palette.text, fill) >= wcagContrastRatio(palette.bg, fill);
  return { color: light ? palette.text : palette.bg, backgroundColor: fill };
}

const same = (a: EpisodeAt | null, b: EpisodeAt) =>
  a !== null && a.season === b.season && a.episode === b.episode;

export function StageEpisodeMap({
  map,
  tint,
  active,
  onPlay,
}: {
  readonly map: EpisodeMap;
  readonly tint: ContentKind;
  readonly active: boolean;
  readonly onPlay: (at: EpisodeAt) => void;
}) {
  const ref = useRef<DOMElement | null>(null);
  const tap = useRowTap<string>();
  const { cell, visible, selected, pointed } = map;
  const label = labelColumns(map.manySeasons);
  const color = contentTintColor(tint);

  const under = (event: MouseEvent): EpisodeAt | null => {
    if (!ref.current) return null;
    const { x, y } = measureElement(ref.current);
    const row = visible[event.y - 1 - y];
    const column = Math.floor((event.x - 1 - x - label) / cell);
    const episode = column < 0 ? undefined : row?.episodes[column];
    return row && episode !== undefined ? { season: row.season, episode } : null;
  };

  useMouseRegion(
    ref,
    "details:episodes",
    {
      onPoint: (event) => map.point(under(event)),
      onInteractionChange: (state) => {
        if (state === "idle") map.point(null);
      },
      onWheel: (direction) => map.move(direction),
      onClick: (event) => {
        const at = under(event);
        if (!at) return;
        const key = `${at.season}:${at.episode}`;
        if (tap(key, same(selected, at)) === "activate") onPlay(at);
        else map.select(at);
      },
    },
    { active },
  );

  return (
    <Box ref={ref} flexDirection="column" flexShrink={0}>
      {visible.map((row, index) => (
        <Text key={`${row.season}:${row.episodes[0]}`} wrap="truncate">
          <Text color={palette.muted}>
            {`${row.first && map.manySeasons ? `S${row.season}` : ""}${
              index === 0 && map.moreAbove
                ? "↑"
                : index === visible.length - 1 && map.moreBelow
                  ? "↓"
                  : ""
            }`.padEnd(label)}
          </Text>
          {row.episodes.map((episode) => (
            <Cell
              key={episode}
              text={`${String(episode).padStart(cell - 1)}${
                map.mark({ season: row.season, episode }) ? FILLER_DOT : " "
              }`}
              heat={strengthColor(
                ratingHeat(map.about({ season: row.season, episode })?.rating),
                color,
              )}
              watched={map.watched({ season: row.season, episode })}
              on={same(selected, { season: row.season, episode })}
              under={same(pointed, { season: row.season, episode })}
            />
          ))}
        </Text>
      ))}
    </Box>
  );
}

function Cell({
  text,
  heat,
  watched,
  on,
  under,
}: {
  readonly text: string;
  readonly heat: string;
  readonly watched: boolean;
  readonly on: boolean;
  readonly under: boolean;
}) {
  if (on) {
    return (
      <Text bold {...onAccent(palette.text)}>
        {text}
      </Text>
    );
  }
  return (
    <Text
      underline={under}
      {...(watched ? { color: palette.muted, dimColor: heat === "" } : onHeat(heat))}
    >
      {text}
    </Text>
  );
}

/** Which rows to draw when they don't all fit: the selected one stays in the middle. */
export function visibleRows(
  rows: readonly EpisodeMapRow[],
  at: EpisodeAt | null,
  budget: number,
): readonly EpisodeMapRow[] {
  const row = at ? placeOnMap(rows, at).row : 0;
  const start = Math.max(0, Math.min(row - Math.floor(budget / 2), rows.length - budget));
  return rows.slice(start, start + budget);
}
