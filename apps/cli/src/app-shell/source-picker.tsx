import { hasCurrentLabel, stripCurrentLabel } from "@/domain/current-label";
import type { PublishedCheck } from "@/services/playback/published-check";
import type { SourceCheck } from "@/services/playback/source-check";
import { Box, Text } from "ink";
import type { ReactNode } from "react";

import { useRowTap } from "./mouse/row-tap";
import type { SourceOption } from "./panel-data";
import { formatResolveSeconds } from "./provider-picker-status";
import { truncateLine } from "./shell-text";
import { palette, statusColor } from "./shell-theme";
import { StageChoices } from "./stage/stage-choices";
import {
  type Lantern,
  type LanternLight,
  lanternRack,
  StageLanterns,
} from "./stage/stage-lanterns";
import { StagePage, type StageFind, useStagePageSpace } from "./stage/stage-page";
import { PRESS } from "./stage/stage-parts";
import type { ShellStatusTone } from "./types";
import { LANTERN_WORDS } from "./use-source-rack";

const NO_CHECKS: ReadonlyMap<string, SourceCheck> = new Map();

const TONE_LIGHT = {
  success: "lit",
  warning: "low",
  error: "out",
  neutral: "unlit",
  info: "unlit",
} satisfies Record<ShellStatusTone, LanternLight>;

/** A source as the page shows it: what was just tried first, then what is on record. */
function withCheck(option: SourceOption, check: SourceCheck | undefined): SourceOption {
  if (check?.state === "checking") {
    return { ...option, badge: "trying it", shortBadge: "trying it", tone: "neutral" };
  }
  if (check?.state === "works") {
    const said = `works, ${formatResolveSeconds(check.ms)}`;
    return { ...option, badge: said, shortBadge: "works", tone: "success", resolveMs: check.ms };
  }
  if (check?.state === "failed") {
    return { ...option, badge: "no answer now", shortBadge: "no answer", tone: "error" };
  }
  return option;
}

function lanternFor(option: SourceOption, check: SourceCheck | undefined): Lantern {
  const inUse = hasCurrentLabel(option.label);
  // The lantern carries the seconds, so the words under it don't say them again.
  const brief = option.shortBadge ?? option.badge ?? "";
  const said = option.resolveMs ? brief : (option.badge ?? brief);
  return {
    id: option.value,
    name: stripCurrentLabel(option.label),
    light: check?.state === "checking" ? "checking" : TONE_LIGHT[option.tone ?? "neutral"],
    said: inUse
      ? option.tone === "neutral" && !check
        ? ["in use"]
        : // Short of room, how the try went says more than what the page already marks.
          [`in use, ${brief}`, check ? brief : "in use"]
      : [said, brief],
    resolveMs: option.resolveMs,
    inUse,
  };
}

/** The source in use says so, along with how it is doing once there is something to say. */
function sourceState(option: SourceOption): string | undefined {
  if (!hasCurrentLabel(option.label)) return option.badge;
  return option.badge && option.tone !== "neutral" ? `in use, ${option.badge}` : "in use";
}

/** What trying them came to, once every one has answered. */
function checkedNotice(options: readonly SourceOption[], checks: ReadonlyMap<string, SourceCheck>) {
  const all = [...checks.values()];
  if (all.length < 2) return null;
  const waiting = all.filter(({ state }) => state === "checking").length;
  const works = [...checks].flatMap(([id, check]) =>
    check.state === "works" ? [{ id, ms: check.ms }] : [],
  );
  if (waiting > 0) return "Asking each one for a well-known title";
  const quickest = works.toSorted((a, b) => a.ms - b.ms)[0];
  const name = options.find(({ value }) => value === quickest?.id)?.label;
  if (!quickest || !name) return "None of them answered. Your connection may be the problem";
  return `${works.length} of ${all.length} work. ${stripCurrentLabel(name)} was quickest, ${formatResolveSeconds(quickest.ms)}`;
}

function publishedLine(works: boolean | undefined): string | null {
  if (works === undefined) return null;
  return works ? "It worked in Kunai's daily check" : "It did not work in Kunai's daily check";
}

/** Which source to play from, how each one is doing, and trying them right here. */
export function SourcePicker({
  options: recorded,
  index,
  find,
  panel,
  checks = NO_CHECKS,
  published,
  onSelect,
  onActivate,
}: {
  readonly options: readonly SourceOption[];
  readonly index: number;
  readonly find: StageFind;
  readonly panel?: ReactNode;
  readonly checks?: ReadonlyMap<string, SourceCheck>;
  readonly published?: PublishedCheck | null;
  readonly onSelect?: (index: number) => void;
  readonly onActivate?: (index: number) => void;
}) {
  const space = useStagePageSpace();
  const tapRow = useRowTap<number>();
  const options = recorded.map((option) => withCheck(option, checks.get(option.value)));
  const at = Math.max(0, Math.min(index, options.length - 1));
  const focused = options[at];
  const filtering = find.value !== "";
  const rack = lanternRack(space, options.length, LANTERN_WORDS);
  const working = options.filter(({ tone }) => tone === "success").length;
  const today = publishedLine(published?.get(focused?.value ?? ""));
  const notice = checkedNotice(options, checks);
  const pick = (row: number) => {
    if (tapRow(row, row === at) === "activate") onActivate?.(row);
    else onSelect?.(row);
  };
  return (
    <StagePage
      name="Sources"
      find={find}
      space={space}
      aside={working > 0 && !notice ? `${working} of ${options.length} lit` : undefined}
      notice={notice ?? (rack || space.split ? null : focused?.previewBody)}
      panel={panel}
      keys={[
        ...(focused
          ? [
              {
                key: "Enter",
                label: hasCurrentLabel(focused.label) ? "keep" : "use this one",
                press: PRESS.enter,
              },
              ...(filtering ? [] : [{ key: "Space", label: "try it", press: PRESS.space }]),
              { key: "Tab", label: "try all", press: PRESS.tab },
            ]
          : []),
        { key: "/", label: "commands", press: PRESS.slash },
        { key: "Esc", label: filtering ? "clear" : "back", press: PRESS.escape },
      ]}
    >
      {!focused ? (
        <Text color={palette.muted}>
          {filtering ? `No source called ${find.value.trim()}` : "No sources here"}
        </Text>
      ) : rack ? (
        <StageLanterns
          lanterns={options.map((option) => lanternFor(option, checks.get(option.value)))}
          index={at}
          rack={rack}
          active={Boolean(onSelect && onActivate)}
          onPick={pick}
        >
          <Box flexDirection="column" height={LANTERN_WORDS} overflow="hidden">
            <Text wrap="truncate" color={palette.text}>
              <Text bold>{stripCurrentLabel(focused.label)}</Text>
              <Text
                color={palette.muted}
              >{`  ${truncateLine(focused.about ?? "", space.width)}`}</Text>
            </Text>
            <Text wrap="truncate" color={palette.textDim}>
              {focused.previewBody}
            </Text>
            {today ? <Text color={palette.muted}>{today}</Text> : null}
          </Box>
        </StageLanterns>
      ) : (
        <StageChoices
          id="source-picker:row"
          // Without a side panel the line under the list says it for the row in focus.
          choices={options.map((option) => ({
            ...option,
            detail: space.split ? option.previewBody : undefined,
          }))}
          index={at}
          space={space}
          rows={space.rows}
          beside={space.split}
          keyOf={(option) => option.value}
          ends={(_row, option) => sourceState(option)}
          endColorOf={(option) => {
            if (option.tone && option.tone !== "neutral") return statusColor(option.tone);
            return hasCurrentLabel(option.label) ? palette.accent : palette.muted;
          }}
          active={Boolean(onSelect && onActivate)}
          onPick={pick}
          onMove={onSelect}
        >
          {today ? <Text color={palette.muted}>{today}</Text> : null}
        </StageChoices>
      )}
    </StagePage>
  );
}
