import { showsEpisodeLabel } from "@/domain/media/content-kind";
import { spokenSeasonEpisode } from "@/domain/media/spoken-episode";
import type { SessionState } from "@/domain/session/SessionState";
import { truncateLine, wrapText } from "@/domain/text-display";
import type { TitleInfo } from "@/domain/types";
import { peekTitleDetail } from "@/services/catalog/TitleDetailService";
import { Box, Text, useInput } from "ink";
import React from "react";

import { formatSearchLoadingLabel } from "./browse-first-run-ui";
import { plainModeEnabled } from "./plain-mode";
import {
  FAILURE_ACTION_LABELS,
  type FailureActionId,
  type FailureView,
} from "./playback-failure-view";
import { SakuraLoader } from "./SakuraLoader";
import { palette } from "./shell-theme";
import { StageBackdrop } from "./stage/stage-backdrop";
import { StageFinding } from "./stage/stage-finding";
import { StageHead, stageHeadroom } from "./stage/stage-head";
import { PRESS, StageActions, StageKeyRow, stageMargin, type StageKey } from "./stage/stage-parts";
import { useStageMounted } from "./stage/stage-store";
import { useViewportPolicy } from "./use-viewport-policy";

export function RootIdleShell({
  state,
  sourceName,
}: {
  state: SessionState;
  /** What the source calls itself, for the line that says who is being asked. */
  sourceName?: string;
}) {
  const currentTitle = state.currentTitle;

  // A bootstrap `-S` search runs before any browse shell exists, so this idle
  // surface is what is on screen while it resolves. Without this branch the
  // root chrome said "searching" over a welcome screen that gave no sign of
  // work in flight -- the loader lives in the browse shell, which is not
  // mounted yet. Reuses the shared loader rather than inventing a second one.
  if (state.searchState === "loading") {
    return (
      <Box flexDirection="column" flexGrow={1}>
        <SakuraLoader
          label={formatSearchLoadingLabel(state.searchQuery)}
          sublabel="esc to cancel"
        />
      </Box>
    );
  }

  // A title was selected but playback has not started yet. `SELECT_TITLE` sets
  // `view: "details"` with `playbackStatus: "idle"`, and every playback path —
  // movie or series — later dispatches `SELECT_EPISODE`, which flips the view to
  // "playback"; so `view === "details"` is reached only during that resolve
  // window and never on a resting/paused session (which sits at "playback").
  // Without this branch the idle surface showed the static session view with no
  // sign of work in flight — the same gap the search branch above closes, one
  // step later in the flow.
  if (currentTitle && state.view === "details") {
    return <PreparingShell state={state} name={currentTitle.name} sourceName={sourceName} />;
  }
  // Before the first page: a greeting here only flashes past.
  if (!currentTitle) return null;
  return <BetweenShell state={state} title={currentTitle} />;
}

/** The artwork every playback screen of this title shows, so none of them swaps it. */
function titleArtwork(title: TitleInfo | null): string | undefined {
  if (!title) return undefined;
  return peekTitleDetail(title.id, title.type)?.artwork?.backdrop ?? title.posterUrl;
}

/**
 * The moment between two screens of one title, such as an episode ending and the
 * countdown to the next. It holds the title in its place so nothing blinks.
 */
function BetweenShell({
  state,
  title,
}: {
  readonly state: SessionState;
  readonly title: TitleInfo;
}) {
  useStageMounted(true);
  const { columns, rows } = useViewportPolicy("playback");
  const margin = plainModeEnabled() ? 0 : stageMargin(columns);
  const width = Math.max(20, columns - 2 - margin * 2);
  const { currentEpisode } = state;
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={margin} overflow="hidden">
      <StageBackdrop url={titleArtwork(title)} look="title" columns={columns} rows={rows} />
      <StageHead
        title={title.name}
        line={
          currentEpisode && showsEpisodeLabel(title)
            ? spokenSeasonEpisode(currentEpisode.season, currentEpisode.episode)
            : undefined
        }
        width={width}
        size={rows >= 25 ? 2 : 1}
      />
    </Box>
  );
}

/** The finding screen, before playback has anything to report: same place, same artwork. */
function PreparingShell({
  state,
  name,
  sourceName,
}: {
  readonly state: SessionState;
  readonly name: string | undefined;
  readonly sourceName: string | undefined;
}) {
  useStageMounted(true);
  const { columns, rows } = useViewportPolicy("playback");
  const margin = plainModeEnabled() ? 0 : stageMargin(columns);
  const width = Math.max(20, columns - 2 - margin * 2);
  return (
    <Box flexDirection="column" flexGrow={1} paddingX={margin} overflow="hidden">
      <StageBackdrop
        url={titleArtwork(state.currentTitle)}
        look="heavy"
        columns={columns}
        rows={rows}
      />
      <StageFinding
        state={{
          title: name?.trim() || "Getting ready",
          operation: "resolving",
          providerName: sourceName,
          stageDetail: "Getting ready…",
        }}
        width={width}
        rows={Math.max(1, rows - 3)}
        elapsed={0}
        moving
      />
      <Box marginTop={1} flexShrink={0}>
        <StageKeyRow keys={[{ key: "Esc", label: "cancel", press: PRESS.escape }]} width={width} />
      </Box>
    </Box>
  );
}

const MAX_TEXT_COLUMNS = 76;

export function ErrorShell({
  title,
  artworkUrl,
  view,
  details,
  statusNote,
  onResolve,
  onRetry,
  onProviders,
  onAddSource,
  onOpenTracks,
  onReportIssue,
  onExportDiagnostics,
}: {
  /** What was being played. */
  title?: string;
  artworkUrl?: string;
  view: FailureView;
  /** What Kunai tried, shown when asked for. */
  details: readonly string[];
  /** Live feedback after an in-panel action (e.g. diagnostics export). */
  statusNote?: string | null;
  onResolve: () => void;
  onRetry?: () => void;
  onProviders?: () => void;
  onAddSource?: () => void;
  onOpenTracks?: () => void;
  onReportIssue?: () => void;
  onExportDiagnostics?: () => void;
}) {
  const [selected, setSelected] = React.useState(0);
  const [detailed, setDetailed] = React.useState(false);
  const safeSelected = Math.min(selected, Math.max(0, view.actions.length - 1));
  const hasReport = Boolean(onReportIssue) && view.actions.includes("report-issue");
  const hasExport = Boolean(onExportDiagnostics) && view.actions.includes("export-diagnostics");
  const run = (id: FailureActionId | undefined) => {
    if (id === "retry") onRetry?.();
    else if (id === "source") onProviders?.();
    else if (id === "add-source") onAddSource?.();
    else if (id === "tracks") onOpenTracks?.();
    else if (id === "report-issue") onReportIssue?.();
    else if (id === "export-diagnostics") onExportDiagnostics?.();
    else onResolve();
  };

  useInput((input, key) => {
    const { actions } = view;
    if (key.escape) onResolve();
    else if (key.return) run(actions[safeSelected]);
    else if (key.leftArrow || key.rightArrow || key.tab) {
      const step = key.leftArrow || (key.tab && key.shift) ? -1 : 1;
      setSelected(
        (at) => (Math.min(at, actions.length - 1) + step + actions.length) % actions.length,
      );
    } else if (input.toLowerCase() === "d") setDetailed((shown) => !shown);
    else if (input.toLowerCase() === "r") onRetry?.();
    else if (input.toLowerCase() === "p") onProviders?.();
    else if (input.toLowerCase() === "a") onAddSource?.();
    else if (input.toLowerCase() === "o") onOpenTracks?.();
    else if (input.toLowerCase() === "i" && hasReport) onReportIssue?.();
    else if (input.toLowerCase() === "e" && hasExport) onExportDiagnostics?.();
  });

  useStageMounted(true);
  const { columns, rows } = useViewportPolicy("playback");
  const margin = plainModeEnabled() ? 0 : stageMargin(columns);
  const width = Math.max(20, columns - 2 - margin * 2);
  const textWidth = Math.min(width, MAX_TEXT_COLUMNS);
  const keys: readonly StageKey[] = [
    ...(view.actions.length > 1 ? [{ key: "←→", label: "choose" }] : []),
    ...(hasReport ? [{ key: "i", label: "report", press: "i" }] : []),
    ...(hasExport ? [{ key: "e", label: "export", press: "e" }] : []),
    { key: "Esc", label: "back", press: PRESS.escape },
    ...(details.length > 0
      ? [{ key: "d", label: detailed ? "hide details" : "details", press: "d" }]
      : []),
  ];

  return (
    <Box flexDirection="column" flexGrow={1} paddingX={margin} overflow="hidden">
      <StageBackdrop url={artworkUrl} look="heavy" columns={columns} rows={rows} />
      <Box
        flexDirection="column"
        flexGrow={1}
        paddingTop={stageHeadroom(rows - 3)}
        overflow="hidden"
      >
        <StageHead above={title} title={view.headline} width={width} size={2} />
        {view.line
          ? wrapText(view.line, textWidth, 3).map((line) => (
              <Text key={line} color={palette.textDim}>
                {line}
              </Text>
            ))
          : null}
        {view.command ? (
          <Box marginTop={1}>
            <Text color={palette.accent}>{truncateLine(view.command, width)}</Text>
          </Box>
        ) : null}
        <Box marginTop={1} flexShrink={0}>
          <StageActions
            id="failure:action"
            labels={view.actions.map((id) => FAILURE_ACTION_LABELS[id])}
            selected={safeSelected}
            active
            onRun={(index) => run(view.actions[index])}
          />
        </Box>
        {view.hint ? (
          <Box flexDirection="column" marginTop={1} flexShrink={0}>
            {wrapText(view.hint, textWidth, 3).map((line) => (
              <Text key={line} color={palette.muted}>
                {line}
              </Text>
            ))}
          </Box>
        ) : null}
        {statusNote ? (
          <Box flexDirection="column" marginTop={1} flexShrink={0}>
            {wrapText(statusNote, textWidth, 2).map((line) => (
              <Text key={line} color={palette.accent}>
                {line}
              </Text>
            ))}
          </Box>
        ) : null}
        {detailed ? (
          <Box flexDirection="column" marginTop={1} overflow="hidden">
            {details.map((line) => (
              <Text key={line} color={palette.muted}>
                {truncateLine(line, width)}
              </Text>
            ))}
          </Box>
        ) : null}
      </Box>
      <Box marginTop={1} flexShrink={0}>
        <StageKeyRow keys={keys} width={width} />
      </Box>
    </Box>
  );
}
