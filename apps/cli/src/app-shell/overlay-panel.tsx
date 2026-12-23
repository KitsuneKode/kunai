import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "./mouse/MouseRegions";
import { useRowTap } from "./mouse/row-tap";
import { useIsInsideOverlay } from "./overlay-layout-context";
import { PickerOptionRow } from "./overlay-picker-row";
import {
  plainModeEnabled,
  plainRuleHeader,
  plainTabLabel,
  VISUAL_SECTION_RULE,
} from "./plain-mode";
import { PosterInitialBlock } from "./poster-initial-block";
import { LoadingState } from "./primitives/LoadingState";
import {
  getWindowStart,
  padColumnsEnd,
  sanitizeTerminalText,
  truncateLine,
  wrapText,
} from "./shell-text";
import { palette, semanticToneColor, statusColor } from "./shell-theme";
import type { ShellPanelLine, ShellPickerOption } from "./types";

export { formatPickerDisplayRow, formatPickerOptionRow } from "./overlay-picker-row.model";

const HistoryProgressBar = React.memo(function HistoryProgressBar({
  percentage,
}: {
  readonly percentage: number;
}) {
  if (plainModeEnabled()) {
    return <>Progress: {Math.round(percentage)}%</>;
  }
  const totalBlocks = 10;
  const filledBlocks = Math.max(
    0,
    Math.min(totalBlocks, Math.round((percentage / 100) * totalBlocks)),
  );
  const emptyBlocks = totalBlocks - filledBlocks;

  return <>[{`${"█".repeat(filledBlocks)}${"░".repeat(emptyBlocks)}`}]</>;
});

export type BrowseOverlay =
  | {
      type: "help" | "about" | "diagnostics" | "history";
      title: string;
      subtitle: string;
      lines: readonly ShellPanelLine[];
      imageUrl?: string;
      loading?: boolean;
      scrollIndex?: number;
    }
  | {
      type: "provider" | "history-picker";
      title: string;
      subtitle: string;
      options: readonly ShellPickerOption<string>[];
      filterQuery: string;
      selectedIndex: number;
      busy?: boolean;
      filterMode?: "all" | "watching" | "completed";
    };

function resolvePanelTone(tone: ShellPanelLine["tone"]): string {
  return statusColor(tone ?? "neutral");
}

export function overlayPickerBusyMessage(type: BrowseOverlay["type"]): string {
  if (type === "provider") return "Updating provider…";
  if (type === "history-picker") return "Loading history…";
  return "Saving settings…";
}

export function OverlayPanel({
  overlay,
  width,
  maxLinesOverride,
  onOptionSelect,
  onOptionActivate,
  onWheel,
}: {
  overlay: BrowseOverlay;
  width: number;
  maxLinesOverride?: number;
  /** Tap on an option row (by its index in `overlay.options`): move the cursor there. */
  onOptionSelect?: (optionIndex: number) => void;
  /** Second tap on the selected row: the same as Enter. */
  onOptionActivate?: (optionIndex: number) => void;
  onWheel?: (direction: "up" | "down") => void;
}) {
  const tapRow = useRowTap<number>();
  const plain = plainModeEnabled();
  const insideOverlay = useIsInsideOverlay();
  const contentWidth = Math.max(24, width - 4);
  const maxLines = maxLinesOverride ?? 6;
  const isPickerOverlay = overlay.type === "provider" || overlay.type === "history-picker";
  const isLineOverlay =
    overlay.type === "help" ||
    overlay.type === "about" ||
    overlay.type === "diagnostics" ||
    overlay.type === "history";
  const optionWindowStart = isPickerOverlay
    ? getWindowStart(overlay.selectedIndex, overlay.options.length, maxLines)
    : 0;
  const optionWindowEnd = optionWindowStart + maxLines;
  const visibleOptions = isPickerOverlay
    ? overlay.options.slice(optionWindowStart, optionWindowEnd)
    : [];
  const pickerAccent = palette.accent;
  const pickerBusyMessage = overlayPickerBusyMessage(overlay.type);

  return (
    <Box marginTop={insideOverlay ? 0 : 1} flexDirection="column" paddingX={insideOverlay ? 0 : 1}>
      {insideOverlay ? null : (
        <>
          <Text color={palette.text} bold>
            {sanitizeTerminalText(overlay.title)}
          </Text>
          <Text color={palette.dim}>{sanitizeTerminalText(overlay.subtitle)}</Text>
        </>
      )}
      {isPickerOverlay ? (
        <>
          <Box marginTop={1}>
            {overlay.filterQuery.length > 0 ? (
              <>
                <Text color={pickerAccent}>Filter: </Text>
                <Text color={palette.text} bold>
                  {overlay.filterQuery}
                </Text>
              </>
            ) : overlay.type === "history-picker" && overlay.filterMode ? (
              plain ? (
                <Text color={palette.text}>
                  {`Filter: ${(["all", "watching", "completed"] as const)
                    .map((mode) => plainTabLabel(mode, overlay.filterMode === mode, true))
                    .join(" | ")} (Tab to cycle)`}
                </Text>
              ) : (
                <Box flexDirection="row">
                  {(["all", "watching", "completed"] as const).map((mode) => {
                    const active = overlay.filterMode === mode;
                    return (
                      <Box key={mode} marginRight={3} flexDirection="column">
                        <Text color={active ? palette.accent : palette.muted}>{mode}</Text>
                        {active ? (
                          <Text color={palette.accent}>{"─".repeat(mode.length)}</Text>
                        ) : null}
                      </Box>
                    );
                  })}
                  <Text color={palette.dim} dimColor>
                    Tab cycle
                  </Text>
                </Box>
              )
            ) : (
              <Text color={palette.dim}>
                {overlay.type === "provider"
                  ? "Type to narrow providers"
                  : overlay.type === "history-picker"
                    ? "Type to narrow history (or filter by 'completed', 'watching')"
                    : "Type to narrow this list"}
              </Text>
            )}
          </Box>
          <Box marginTop={1} flexDirection="row">
            <Box flexDirection="column" flexGrow={1}>
              {optionWindowStart > 0 ? (
                <Text color={palette.dim}>{plain ? "More items above" : " ▲ ..."}</Text>
              ) : null}
              {visibleOptions.map((option, index) => {
                const optionIndex = optionWindowStart + index;
                const selected = optionIndex === overlay.selectedIndex;
                // Section separator — render as a non-selectable group header
                if (typeof option.value === "string" && option.value.startsWith("section:")) {
                  const isHistory = overlay.type === "history-picker";
                  const headerLabel = option.label.toUpperCase();
                  const usesAccent = isHistory;
                  return (
                    <Box key={`section-${option.value}`} marginTop={1} flexDirection="column">
                      <Text color={usesAccent ? palette.text : palette.dim} bold={usesAccent}>
                        {headerLabel}
                      </Text>
                      {usesAccent && !plain ? (
                        <Text color={palette.accent}>{"─".repeat(headerLabel.length)}</Text>
                      ) : null}
                    </Box>
                  );
                }
                const rowAccentColor =
                  option.tone === "success"
                    ? palette.ok
                    : option.tone === "warning"
                      ? semanticToneColor("warning")
                      : option.tone === "info"
                        ? semanticToneColor("info")
                        : option.tone === "error"
                          ? palette.dangerText
                          : null;
                // Treatment C: selection is shown by a single accent bar (rendered by
                // PickerOptionRow) + the elevated surface, not per-row ✓/▶/○ marker soup.
                // Watched/current/resume state is carried by row tone + trailing badge + detail.
                // Derive dot indicator for settings rows
                const effectiveLabel = option.label;
                const isHistoryPicker = overlay.type === "history-picker";
                const historyPosterWidth = 4;
                const prefixWidth =
                  !plain && isHistoryPicker && option.posterTitle ? historyPosterWidth + 1 : 0;
                const historyRowWidth = Math.max(0, contentWidth - prefixWidth);
                return (
                  <MouseTarget
                    key={`${option.value}-${optionIndex}`}
                    id={`overlay-panel:option:${optionIndex}`}
                    flexDirection="column"
                    active={Boolean(onOptionSelect && onOptionActivate)}
                    onClick={() => {
                      if (tapRow(optionIndex, selected) === "activate") {
                        onOptionActivate?.(optionIndex);
                      } else {
                        onOptionSelect?.(optionIndex);
                      }
                    }}
                    onWheel={onWheel}
                  >
                    <Box
                      backgroundColor={selected && !plain ? palette.accentFill : undefined}
                      flexDirection="row"
                    >
                      {!plain && isHistoryPicker && option.posterTitle ? (
                        <Box marginRight={1}>
                          <PosterInitialBlock
                            title={option.posterTitle}
                            width={historyPosterWidth}
                            height={3}
                          />
                        </Box>
                      ) : null}
                      <Box flexDirection="column" flexGrow={1}>
                        <Text bold={selected} wrap="truncate-end">
                          <PickerOptionRow
                            label={effectiveLabel}
                            detail={option.detail}
                            badge={option.badge}
                            width={historyRowWidth}
                            selected={selected}
                            accentColor={rowAccentColor}
                            pickerAccent={pickerAccent}
                            alignBadgeEnd={overlay.type === "provider"}
                            // A failing provider is still a choice, not a destructive
                            // row: its name stays neutral and the badge carries the state.
                            labelColor={
                              option.tone === "error" && overlay.type !== "provider"
                                ? palette.dangerText
                                : undefined
                            }
                          />
                        </Text>
                        {isHistoryPicker && option.historyProgress ? (
                          <Text
                            color={option.historyProgress.completed ? palette.ok : palette.accent}
                          >
                            <HistoryProgressBar percentage={option.historyProgress.percentage} />
                            {plain ? "" : `  ${option.historyProgress.percentage}%`}
                          </Text>
                        ) : null}
                      </Box>
                    </Box>
                  </MouseTarget>
                );
              })}
              {optionWindowEnd < overlay.options.length ? (
                <Text color={palette.dim}>{plain ? "More items below" : " ▼ ..."}</Text>
              ) : null}
            </Box>
          </Box>
          {/*
            Only the notifications list still carries its keys here. The provider
            picker gets its count from the context strip and
            their keys from the shell footer; a second copy was the same hint
            said twice, with two different counts.
          */}
          {overlay.busy ? (
            <LoadingState message={pickerBusyMessage} framed />
          ) : overlay.type === "history-picker" ? (
            <Box marginTop={1}>
              <Text color={palette.dim}>
                {`${overlay.options.length} items  ·  ↑↓ choose · Enter select · Esc close`}
              </Text>
            </Box>
          ) : null}
        </>
      ) : isLineOverlay && overlay.loading ? (
        <LoadingState message="Loading panel…" framed />
      ) : isLineOverlay ? (
        <Box marginTop={1} flexDirection="column">
          {overlay.lines
            .slice(overlay.scrollIndex ?? 0, (overlay.scrollIndex ?? 0) + maxLines)
            .map((line: ShellPanelLine) => {
              const isHeader = !line.detail && line.label.startsWith(VISUAL_SECTION_RULE);
              if (isHeader) {
                // Section rule — small top gap for grouping, no per-line blank lines.
                return (
                  <Box key={`${line.label}-h`} marginTop={1}>
                    <Text color={palette.muted}>
                      {truncateLine(plainRuleHeader(line.label, plain), contentWidth)}
                    </Text>
                  </Box>
                );
              }
              const labelWidth = Math.min(16, Math.max(8, Math.floor(contentWidth * 0.26)));
              const detailLines = line.detail
                ? wrapText(line.detail, contentWidth - labelWidth - 1, 6)
                : [];
              // Short fact → inline "label  value"; long detail (synopsis) → label
              // then wrapped body. Either way: no blank line between facts.
              if (detailLines.length <= 1) {
                return (
                  <Box key={`${line.label}-${line.detail ?? ""}`}>
                    <Text color={resolvePanelTone(line.tone)}>
                      {padColumnsEnd(truncateLine(line.label, labelWidth), labelWidth)}
                    </Text>
                    <Text color={palette.dim}>{detailLines[0] ?? ""}</Text>
                  </Box>
                );
              }
              return (
                <Box key={`${line.label}-multi`} flexDirection="column">
                  <Text color={resolvePanelTone(line.tone)}>
                    {truncateLine(line.label, contentWidth)}
                  </Text>
                  {detailLines.map((detailLine) => (
                    <Text key={`${line.label}-${detailLine}`} color={palette.dim}>
                      {detailLine}
                    </Text>
                  ))}
                </Box>
              );
            })}
          {/*
            No hint line here. The context strip above already reports position
            ("18/57 lines") and the shell footer below already lists the keys, so
            this rendered a third near-identical line — the diagnostics overlay
            ended up stacking three of them.
          */}
        </Box>
      ) : null}
    </Box>
  );
}
