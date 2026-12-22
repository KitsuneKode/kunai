import { Box, Text } from "ink";
import React from "react";

import type { DetailsPanelData } from "./details-panel";
import { plainBorderStyle, plainModeEnabled } from "./plain-mode";
import { padColumnsEnd, truncateAtWord, truncateLine } from "./shell-text";
import { palette, semanticToneColor } from "./shell-theme";
import type { ShellPanelLine } from "./types";

const DETAIL_FACT_LABEL_WIDTH = 10;

function sheetLineColor(tone: ShellPanelLine["tone"]): string {
  if (!tone || tone === "neutral") return palette.text;
  return semanticToneColor(tone);
}

export function DetailsSheetUI({
  data,
  lines,
  width = 48,
  scrollIndex = 0,
  maxVisibleLines = 12,
}: {
  readonly data: DetailsPanelData;
  readonly lines: readonly ShellPanelLine[];
  readonly width?: number;
  readonly scrollIndex?: number;
  readonly maxVisibleLines?: number;
}) {
  const { primary } = data;
  const headerLines = [
    primary.title,
    [primary.type, primary.year, ...(primary.genres?.slice(0, 3) ?? [])]
      .filter(Boolean)
      .join(" · "),
    primary.synopsis ? truncateAtWord(primary.synopsis, width * 2) : undefined,
  ].filter((line): line is string => Boolean(line));
  const bodyStart = headerLines.length;
  const scrollable = lines.slice(bodyStart);
  const maxScroll = Math.max(0, scrollable.length - maxVisibleLines);
  const clampedScroll = Math.min(scrollIndex, maxScroll);
  const visible = scrollable.slice(clampedScroll, clampedScroll + maxVisibleLines);

  const plain = plainModeEnabled();
  return (
    // The bordered card may shrink to the rows its slot leaves; the content
    // column never does. Shrinking each row instead let Ink paint text over
    // text whenever the card was taller than its slot (medium-width browse).
    <Box
      flexDirection="column"
      width={width}
      borderStyle={plainBorderStyle("single", plain)}
      borderColor={plain ? undefined : palette.line}
      paddingX={plain ? 0 : 1}
      overflow="hidden"
    >
      <Box flexDirection="column" flexShrink={0}>
        <Text color={palette.text} bold>
          {truncateLine(primary.title, width - 2)}
        </Text>
        <Text color={palette.muted}>
          {[primary.type, primary.year, ...(primary.genres?.slice(0, 3) ?? [])]
            .filter(Boolean)
            .join(plain ? ", " : " · ")}
        </Text>
        {primary.synopsis ? (
          <Box marginTop={1}>
            <Text color={palette.dim}>{truncateAtWord(primary.synopsis, width * 2)}</Text>
          </Box>
        ) : null}
        <Box marginTop={1} flexDirection="column">
          {visible.map((line) =>
            line.detail === "" && line.label.startsWith("───") ? (
              plain ? (
                <Text key={line.label} color={palette.text} bold>
                  {line.label.replace(/^─+\s*|\s*─+$/gu, "")}
                </Text>
              ) : (
                <Text key={line.label} color={palette.muted}>
                  {line.label}
                </Text>
              )
            ) : plain ? (
              <Text key={`${line.label}:${line.detail ?? ""}`} color={sheetLineColor(line.tone)}>
                {line.detail ? `${line.label}: ${line.detail}` : line.label}
              </Text>
            ) : (
              <Box key={`${line.label}:${line.detail ?? ""}`}>
                <Text color={palette.dim}>
                  {padColumnsEnd(
                    truncateLine(line.label, DETAIL_FACT_LABEL_WIDTH),
                    DETAIL_FACT_LABEL_WIDTH,
                  )}{" "}
                </Text>
                <Text color={sheetLineColor(line.tone)}>
                  {/* Border (2) + padding (2) + the gap after the label (1). At -3
                      the value overran the row by two columns and wrapped. */}
                  {truncateLine(line.detail ?? "", width - DETAIL_FACT_LABEL_WIDTH - 5)}
                </Text>
              </Box>
            ),
          )}
        </Box>
        {scrollable.length > maxVisibleLines ? (
          <Text color={palette.dim} dimColor={!plain}>
            {plain
              ? [
                  clampedScroll > 0 ? "More above" : "",
                  clampedScroll < maxScroll ? "More below" : "",
                ]
                  .filter(Boolean)
                  .join(", ")
              : `${clampedScroll > 0 ? "▲ " : ""}${clampedScroll < maxScroll ? "▼ scroll" : ""}`}
          </Text>
        ) : null}
      </Box>
    </Box>
  );
}
