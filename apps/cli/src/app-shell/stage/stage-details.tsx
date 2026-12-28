// One title, and everything that can be done with it
//
// Actions are buttons on one row instead of letters to remember: arrows pick,
// Enter runs, a click does both. Play is first, so Enter alone still plays.

import type { EpisodeAt } from "@/domain/media/episode-map";
import { seasonEpisodeCode } from "@/domain/media/spoken-episode";
import {
  cleanEpisodeSynopsis,
  formatEpisodeAirDate,
  isPlaceholderEpisodeName,
} from "@/services/catalog/episode-display";
import { Box, Text } from "ink";
import React from "react";

import type { DetailsSheetModel } from "../details-sheet.model";
import { plainModeEnabled } from "../plain-mode";
import { sanitizeTerminalText, truncateLine, wrapText } from "../shell-text";
import { contentTintColor, palette } from "../shell-theme";
import { StageArt, stageArtBeside } from "./stage-art";
import { FILLER_DOT, StageEpisodeMap } from "./stage-episode-map";
import { StageActions, StageFact } from "./stage-parts";
import { StageTitle } from "./stage-title";
import type { EpisodeMap } from "./use-episode-map";

export type DetailsActionId = "play" | "watchlist" | "queue" | "download" | "trailer" | "page";

export type DetailsAction = { readonly id: DetailsActionId; readonly label: string };

export function detailsActions(
  sheet: DetailsSheetModel | undefined,
  can: {
    readonly play: boolean;
    readonly watchlist: boolean;
    readonly queue: boolean;
    readonly queued?: boolean;
    readonly download: boolean;
    readonly trailer: boolean;
    readonly trailerOn?: boolean;
    readonly page: boolean;
  },
): readonly DetailsAction[] {
  const link = sheet?.links.items[0];
  const actions: DetailsAction[] = [];
  if (can.play) actions.push({ id: "play", label: "Play" });
  if (can.watchlist) actions.push({ id: "watchlist", label: "Save" });
  if (can.queue) actions.push({ id: "queue", label: can.queued ? "Remove from Queue" : "Queue" });
  if (can.download) actions.push({ id: "download", label: "Download" });
  if (can.trailer && sheet?.trailerUrl) {
    actions.push({ id: "trailer", label: can.trailerOn ? "Stop trailer" : "Trailer" });
  }
  if (can.page && link) actions.push({ id: "page", label: link.label });
  return actions;
}

/** How the page divides its rows. The episodes get what the words leave. */
export function detailsLayout({
  art,
  width,
  rows,
  episodes,
}: {
  /** The wide picture, when it is not already behind the words. */
  readonly art: string | undefined;
  readonly width: number;
  readonly rows: number;
  /** The title has a grid of them to show. */
  readonly episodes: boolean;
}) {
  const roomy = rows >= (episodes ? 25 : 22);
  const { textWidth: beside, ...picture } = stageArtBeside(art, width, rows);
  const spare = episodes ? rows - (roomy ? 21 : 9) : 0;
  return {
    rows,
    roomy,
    picture,
    textWidth: Math.min(beside, 84),
    mapRows: spare < 2 ? 0 : Math.min(spare, 12),
  };
}

export function StageDetails({
  sheet,
  actions,
  selected,
  layout,
  episodes,
  fillerCount,
  trailer,
  active,
  onRun,
  onEpisode,
}: {
  readonly sheet: DetailsSheetModel;
  readonly actions: readonly DetailsAction[];
  /** Null while an episode is selected instead of a button. */
  readonly selected: number | null;
  readonly layout: ReturnType<typeof detailsLayout>;
  readonly episodes: EpisodeMap | null;
  /** "24 of 220 are filler", when that is known of every episode. */
  readonly fillerCount?: string | null;
  /** Plays in place of the summary and the facts, so it can be large. */
  readonly trailer?: ((width: number, rows: number) => React.ReactNode) | null;
  readonly active: boolean;
  readonly onRun: (index: number) => void;
  readonly onEpisode: (at: EpisodeAt) => void;
}) {
  const { roomy, textWidth, rows } = layout;
  const about = episodes?.pointed ?? episodes?.selected;
  const meta = truncateLine([sheet.header.metaLine, ...sheet.header.genres].join(", "), textWidth);
  const [kindWord = ""] = /^[A-Z]\w+/.exec(meta) ?? [];
  // 9 rows of words and the 5 gaps between them.
  const airy = roomy || (episodes?.visible.length ?? 0) + 14 <= rows;
  return (
    <Box justifyContent="space-between">
      <Box flexDirection="column" width={textWidth} rowGap={airy ? 1 : 0}>
        <Box flexDirection="column">
          <StageTitle title={sheet.header.title} width={textWidth} size={roomy ? 3 : 2} />
          <Text color={palette.textDim}>
            <Text color={contentTintColor(sheet.header.kind)}>{kindWord}</Text>
            {meta.slice(kindWord.length)}
          </Text>
        </Box>
        {trailer ? null : (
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
        )}
        <StageActions
          id="details:action"
          labels={actions.map((action) => action.label)}
          selected={selected ?? -1}
          active={active}
          onRun={onRun}
        />
        {trailer?.(textWidth, rows - (roomy ? 8 : 5))}
        {episodes && !plainModeEnabled() ? (
          <StageEpisodeMap
            map={episodes}
            tint={sheet.header.kind}
            active={active}
            onPlay={onEpisode}
          />
        ) : null}
        {sheet.detailError ? <Text color={palette.dangerText}>{sheet.detailError}</Text> : null}
        {trailer ? null : about && episodes ? (
          <EpisodeWords at={about} map={episodes} width={textWidth} roomy={roomy} />
        ) : (
          <TitleFacts
            sheet={sheet}
            width={textWidth}
            roomy={roomy}
            fillerCount={
              fillerCount && episodes && !plainModeEnabled()
                ? `${fillerCount} (${FILLER_DOT})`
                : fillerCount
            }
          />
        )}
      </Box>
      <StageArt {...layout.picture} />
    </Box>
  );
}

function TitleFacts({
  sheet,
  width,
  roomy,
  fillerCount,
}: {
  readonly sheet: DetailsSheetModel;
  readonly width: number;
  readonly roomy: boolean;
  readonly fillerCount?: string | null;
}) {
  const { facts, your } = sheet;
  const seasons = sheet.seasons.items.length;
  const length = [
    // "24 of 220 are filler" says how many there are too.
    fillerCount ?? facts.episodes,
    seasons > 1 && !facts.episodes ? `${seasons} seasons` : null,
    facts.runtime,
  ];
  return (
    <Box flexDirection="column">
      <StageFact label="Progress" value={your.progressLabel} width={width} />
      <StageFact label="Length" value={length.filter(Boolean).join(", ")} width={width} />
      <StageFact label="Studio" value={facts.studio} width={width} />
      {roomy ? (
        <>
          <StageFact label="Cast" value={sheet.cast.names.join(", ")} width={width} />
          <StageFact label="Rated" value={facts.contentRating} width={width} />
          <StageFact
            label="Source"
            value={[...your.providers, your.offline ? "downloaded" : ""].filter(Boolean).join(", ")}
            width={width}
          />
          <StageFact label="Subtitles" value={your.subs.join(", ")} width={width} />
        </>
      ) : null}
    </Box>
  );
}

/** What one episode is, in the place the title's own facts have. */
function EpisodeWords({
  at,
  map,
  width,
  roomy,
}: {
  readonly at: EpisodeAt;
  readonly map: EpisodeMap;
  readonly width: number;
  readonly roomy: boolean;
}) {
  const row = map.about(at);
  const code = map.manySeasons ? seasonEpisodeCode(at.season, at.episode) : `Episode ${at.episode}`;
  const name = row && !isPlaceholderEpisodeName(at.episode, row.name) ? row.name : null;
  const facts = [
    row?.rating ? `★${row.rating.toFixed(1)}` : null,
    formatEpisodeAirDate(row?.airDate),
    row?.runtimeMinutes ? `${row.runtimeMinutes} min` : null,
    map.watched(at) ? "watched" : null,
    map.mark(at),
  ];
  const story = cleanEpisodeSynopsis(row?.overview) ?? "";
  return (
    <Box flexDirection="column">
      <Text bold color={palette.text}>
        {truncateLine(sanitizeTerminalText(name ? `${code}, ${name}` : code), width)}
      </Text>
      <Text color={palette.textDim}>{facts.filter(Boolean).join(", ") || " "}</Text>
      {wrapText(sanitizeTerminalText(story), Math.min(64, width), roomy ? 3 : 1).map((line) => (
        <Text key={line} color={palette.muted}>
          {line}
        </Text>
      ))}
    </Box>
  );
}
