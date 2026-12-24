// What you watched, how much and when

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { requestAppShutdown } from "@/app/session/shutdown-request";
import type { Container } from "@/container";
import { localDayKey } from "@/domain/calendar/local-day";
import type { StatsFormatter } from "@/domain/lists/StatsFormatter";
import type { StatsService } from "@/domain/lists/StatsService";
import { copyToClipboard } from "@/infra/clipboard";
import { Box, Text, useInput } from "ink";
import { useEffect, useMemo, useRef, useState } from "react";

import { HelpShell } from "./help-shell";
import { useUnveil } from "./hooks/use-unveil";
import { helpSectionsForScope } from "./keybindings";
import { MouseTarget } from "./mouse/MouseRegions";
import { plainModeEnabled } from "./plain-mode";
import { mountRootContent } from "./root-content-state";
import { measureColumns, truncateLine } from "./shell-text";
import { palette } from "./shell-theme";
import { StagePage, useStagePageSpace, type StagePageSpace } from "./stage/stage-page";
import { PRESS } from "./stage/stage-parts";
import { StageTitle } from "./stage/stage-title";
import {
  buildStatsView,
  STATS_KINDS,
  STATS_RANGE_DAYS,
  STATS_RANGES,
  STATS_TAB_LABELS,
  STATS_TABS,
  statsKindFromIndex,
  statsRangeFromIndex,
  statsTabFromIndex,
  type StatsBarRow,
  type StatsFact,
  type StatsView,
} from "./stats-view";

const NOTICE_MS = 3_000;
/** Steps the year and the bars draw in with, as the page opens. */
const DRAW_STEPS = 13;

/** One set of choices on a line, the way a tab strip draws them. */
function Choices({
  id,
  labels,
  index,
  onPick,
}: {
  readonly id: string;
  readonly labels: readonly string[];
  readonly index: number;
  readonly onPick?: (index: number) => void;
}) {
  return (
    <Box flexShrink={0} columnGap={3}>
      {labels.map((label, at) => {
        const on = at === index;
        return (
          <MouseTarget
            key={label}
            id={`stats:${id}:${at}`}
            lift
            active={onPick !== undefined}
            flexShrink={0}
            onClick={() => onPick?.(at)}
          >
            <Text bold={on} color={on ? palette.text : palette.muted}>
              {on && plainModeEnabled() ? `[${label}]` : label}
            </Text>
          </MouseTarget>
        );
      })}
    </Box>
  );
}

function Facts({ facts, width }: { readonly facts: readonly StatsFact[]; readonly width: number }) {
  const labelColumns = Math.max(...facts.map((fact) => measureColumns(fact.label)), 1) + 2;
  return (
    <Box flexDirection="column" width={width} flexShrink={0}>
      {facts.map((fact) => (
        <Text key={fact.label} wrap="truncate">
          <Text color={palette.muted}>{fact.label.padEnd(labelColumns)}</Text>
          <Text color={palette.text}>
            {truncateLine(fact.value, Math.max(6, width - labelColumns))}
          </Text>
        </Text>
      ))}
    </Box>
  );
}

function Bars({
  heading,
  rows,
  width,
  shown,
}: {
  readonly heading: string;
  readonly rows: readonly StatsBarRow[];
  readonly width: number;
  readonly shown: number;
}) {
  const meta = Math.max(...rows.map((row) => measureColumns(row.meta)), 1);
  const bar = Math.max(6, Math.min(24, Math.floor(width * 0.28)));
  const longest = Math.max(...rows.map((row) => measureColumns(row.label)), 1);
  const label = Math.max(6, Math.min(longest, width - bar - meta - 4));
  return (
    <Box flexDirection="column" width={width} flexShrink={0}>
      <Text color={palette.muted}>{heading}</Text>
      {rows.map((row) => {
        const name = truncateLine(row.label, label);
        if (plainModeEnabled()) return <Text key={row.id}>{`${row.label}: ${row.meta}`}</Text>;
        const filled = row.share > 0 ? Math.max(1, Math.round(row.share * shown * bar)) : 0;
        return (
          <Text key={row.id} wrap="truncate">
            <Text color={palette.text}>
              {name + " ".repeat(Math.max(0, label - measureColumns(name)) + 2)}
            </Text>
            <Text color={row.color}>{"━".repeat(filled)}</Text>
            <Text color={palette.lineStrong}>{"─".repeat(bar - filled)}</Text>
            <Text color={palette.textDim}>{`  ${row.meta}`}</Text>
          </Text>
        );
      })}
    </Box>
  );
}

function Year({
  heatmap,
  shown,
}: {
  readonly heatmap: NonNullable<StatsView["heatmap"]>;
  readonly shown: number;
}) {
  const lit = Math.ceil(heatmap.weeks.length * shown);
  return (
    <Box flexDirection="column" flexShrink={0}>
      <Text color={palette.muted}>{`    ${heatmap.months}`}</Text>
      {heatmap.days.map((day, at) => (
        <Text key={day.key}>
          <Text color={palette.muted}>{day.label.padEnd(4)}</Text>
          {heatmap.weeks.map((week, column) => {
            const cell = week.cells[at];
            return (
              <Text key={week.start} color={column < lit ? cell?.color : palette.line}>
                {`${cell?.char ?? " "} `}
              </Text>
            );
          })}
        </Text>
      ))}
    </Box>
  );
}

/** How the time splits, and what the colours of the squares above it mean. */
function Mix({ view, width }: { readonly view: StatsView; readonly width: number }) {
  if (view.mix.length === 0) return null;
  const bar = Math.min(width, 60);
  return (
    <Box flexDirection="column" flexShrink={0}>
      {plainModeEnabled() ? null : (
        <Text wrap="truncate">
          {view.mix.map((part) => (
            <Text key={part.label} color={part.color}>
              {"━".repeat(Math.max(1, Math.round(part.share * bar)))}
            </Text>
          ))}
        </Text>
      )}
      <Box columnGap={3}>
        {view.mix.map((part) => (
          <Text key={part.label}>
            <Text color={part.color}>{part.label}</Text>
            <Text color={palette.textDim}>{` ${Math.round(part.share * 100)}%`}</Text>
          </Text>
        ))}
      </Box>
    </Box>
  );
}

/** Everything under the tabs. Drawn from the view alone, so a capture shows the real thing. */
export function StatsBody({
  view,
  space,
  onRange,
  onKind,
  shown = 1,
}: {
  readonly view: StatsView;
  readonly space: Pick<StagePageSpace, "width" | "rows">;
  readonly onRange?: (index: number) => void;
  readonly onKind?: (index: number) => void;
  /** How much of the year and the bars has been drawn, 0 to 1. */
  readonly shown?: number;
}) {
  const width = Math.min(space.width, 112);
  const paired = width >= 84;
  const half = paired ? Math.floor((width - 4) / 2) : width;
  return (
    <Box flexDirection="column" width={width}>
      <Box flexDirection={paired ? "row" : "column"} justifyContent="space-between" flexShrink={0}>
        <Choices id="kind" labels={view.kindLabels} index={view.kindIndex} onPick={onKind} />
        <Choices id="range" labels={view.rangeLabels} index={view.rangeIndex} onPick={onRange} />
      </Box>
      <Box height={1} flexShrink={0} />
      {view.empty ? (
        <>
          <StageTitle title={view.empty.title} width={width} size={2} />
          <Text color={palette.textDim}>{view.empty.text}</Text>
        </>
      ) : view.tab === "overview" ? (
        <Box flexDirection="column" rowGap={1}>
          <Box flexDirection="column" flexShrink={0}>
            <StageTitle title={view.hero} width={width} size={2} />
            <Text color={palette.textDim}>{view.heroLine}</Text>
          </Box>
          {view.heatmap && !plainModeEnabled() ? (
            <Year heatmap={view.heatmap} shown={shown} />
          ) : null}
          {view.showMix ? <Mix view={view} width={width} /> : null}
          <Box flexDirection={paired ? "row" : "column"} columnGap={4} rowGap={1}>
            <Facts facts={view.facts} width={half} />
            {view.titles.length > 0 ? (
              <Bars heading="Most watched" rows={view.titles} width={half} shown={shown} />
            ) : null}
          </Box>
        </Box>
      ) : view.tab === "titles" ? (
        <Bars heading="Most watched" rows={view.titles} width={width} shown={shown} />
      ) : (
        <Box flexDirection="column" rowGap={1}>
          <Facts facts={view.habits} width={width} />
          {view.genres.length > 0 ? (
            <Bars heading="Genres" rows={view.genres} width={width} shown={shown} />
          ) : (
            <Text color={palette.muted}>Genres show up here when Kunai is online.</Text>
          )}
          {view.genreNote ? <Text color={palette.muted}>{view.genreNote}</Text> : null}
        </Box>
      )}
    </Box>
  );
}

const step = (index: number, length: number, delta: number): number =>
  (index + delta + length) % length;

export function StatsShell({
  statsService,
  statsFormatter,
  exportDir,
  sourceName,
  onBack,
}: {
  readonly statsService: StatsService;
  readonly statsFormatter: StatsFormatter;
  readonly exportDir: string;
  /** The name a source goes by everywhere else. */
  readonly sourceName?: (id: string) => string;
  readonly onBack: () => void;
}) {
  const [tabIdx, setTabIdx] = useState(0);
  const [rangeIdx, setRangeIdx] = useState(0);
  const [kindIdx, setKindIdx] = useState(0);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const space = useStagePageSpace(true);
  // Quick at first, then settling.
  const shown = 1 - (1 - useUnveil(DRAW_STEPS, true) / DRAW_STEPS) ** 3;

  const tab = statsTabFromIndex(tabIdx);
  const range = statsRangeFromIndex(rangeIdx);
  const kind = statsKindFromIndex(kindIdx);
  const windowDays = STATS_RANGE_DAYS[range];
  const mediaKind = kind === "all" ? undefined : kind;

  const stats = useMemo(
    () => statsService.getStats(windowDays, mediaKind),
    [statsService, windowDays, mediaKind],
  );
  const [statsWithGenres, setStatsWithGenres] = useState(stats);
  useEffect(() => {
    setStatsWithGenres(stats);
    let cancelled = false;
    void statsService.fetchGenreBreakdown(windowDays, mediaKind).then((breakdown) => {
      if (!cancelled) setStatsWithGenres(statsService.applyGenreBreakdown(stats, breakdown));
      return undefined;
    });
    return () => {
      cancelled = true;
    };
  }, [stats, statsService, windowDays, mediaKind]);

  const view = useMemo(
    () => buildStatsView({ stats: statsWithGenres, tab, range, kind, space, sourceName }),
    [statsWithGenres, tab, range, kind, space, sourceName],
  );

  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );
  const say = (text: string, failed = false) => {
    setNotice({ text, failed });
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };

  const copySummary = async () => {
    const text = [
      statsFormatter.formatSummaryLine(stats),
      statsFormatter.formatWeeklyDigest(stats),
      "",
      statsFormatter.formatTopShows(stats.topShows.slice(0, 5)),
    ]
      .join("\n")
      .trim();
    if (await copyToClipboard(text)) say("Copied. Paste it anywhere");
    else say("Nothing here can copy text", true);
  };

  const saveFiles = async () => {
    const dir = join(exportDir, "stats");
    const base = join(dir, `kunai-stats-${localDayKey(new Date())}`);
    try {
      await mkdir(dir, { recursive: true });
      await Bun.write(`${base}.json`, statsService.exportStatsJson(windowDays, mediaKind));
      await Bun.write(`${base}.csv`, statsService.exportStatsCsv(windowDays, mediaKind));
      say(`Saved in ${dir}`);
    } catch (error) {
      say(`Could not save: ${error instanceof Error ? error.message : String(error)}`, true);
    }
  };

  useInput((input, key) => {
    if (key.ctrl && (input === "c" || input === "\x03")) {
      requestAppShutdown({ reason: "SIGINT", exitCode: 130 });
      return;
    }
    const plainKey = !key.ctrl && !key.meta;
    // The key list closes on `?` itself.
    if (showKeys) {
      if (key.escape) setShowKeys(false);
      return;
    }
    if (key.escape || (plainKey && input === "q")) return onBack();
    // Three things change on their own here: the tab, the time and the kind.
    // Each has one key, and every key has a way back.
    if (key.tab) {
      setTabIdx((index) => step(index, STATS_TABS.length, key.shift ? -1 : 1));
    } else if (key.leftArrow || key.rightArrow) {
      setKindIdx((index) => step(index, STATS_KINDS.length, key.leftArrow ? -1 : 1));
    } else if (!plainKey) {
      return;
    } else if (input === "?") {
      // Stats is a root view, not an overlay, so the shared `?` page cannot
      // open over it. The same page, given these keys, opens in its place.
      setShowKeys(true);
    } else if (input === "r" || input === "R") {
      setRangeIdx((index) => step(index, STATS_RANGES.length, input === "R" ? -1 : 1));
    } else if (input === "1" || input === "2" || input === "3") {
      setRangeIdx(Number(input) - 1);
    } else if (input === "s") {
      void copySummary();
    } else if (input === "e") {
      void saveFiles();
    }
  });

  if (showKeys) {
    return (
      <HelpShell
        sections={helpSectionsForScope("stats")}
        commandMode={false}
        hasCommands={false}
        onClose={() => setShowKeys(false)}
      />
    );
  }

  return (
    <StagePage
      name="Stats"
      tabs={STATS_TABS.map((id, index) => ({ id, label: STATS_TAB_LABELS[index] ?? id }))}
      tab={tab}
      onTab={(id) =>
        setTabIdx(
          Math.max(
            0,
            STATS_TABS.findIndex((name) => name === id),
          ),
        )
      }
      space={space}
      notice={notice?.text}
      noticeColor={notice?.failed ? palette.dangerText : undefined}
      keys={[
        { key: "Tab", label: "next page", press: PRESS.tab },
        { key: "← →", label: "kind" },
        { key: "R", label: "time", press: "r" },
        { key: "S", label: "copy", press: "s" },
        { key: "E", label: "save as a file", press: "e" },
        { key: "Esc", label: "back", press: PRESS.escape },
      ]}
    >
      <StatsBody
        view={view}
        space={space}
        onRange={setRangeIdx}
        onKind={setKindIdx}
        shown={shown}
      />
    </StagePage>
  );
}

export function openStatsShell(container: Container): Promise<void> {
  return mountRootContent<undefined>({
    kind: "picker",
    renderContent: (finish) => (
      <StatsShell
        statsService={container.statsService}
        statsFormatter={container.statsFormatter}
        exportDir={container.dataDir}
        sourceName={(id) => container.providerRegistry.get(id)?.metadata.name ?? id}
        onBack={() => finish(undefined)}
      />
    ),
    fallbackValue: undefined,
  }).result;
}
