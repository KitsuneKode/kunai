import type { FilterWord } from "@/domain/search/filter-catalog";
import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { measureColumns, sanitizeTerminalText, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";

export type FittedFilterWords = {
  readonly shown: readonly { readonly word: FilterWord; readonly gap: string }[];
  readonly hidden: number;
  readonly used: number;
};

/** Fit as many whole filter words as fit in `width`, reserving `+N more` when overflowing. */
export function fitFilterWords(
  words: readonly FilterWord[],
  width: number,
  gap: string,
): FittedFilterWords {
  const shown: { readonly word: FilterWord; readonly gap: string }[] = [];
  let used = 0;
  let hidden = 0;

  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    if (!word) continue;
    const prefix = index === 0 ? "" : gap;
    const clean = sanitizeTerminalText(word.label);
    const need = measureColumns(prefix) + measureColumns(clean);
    const moreCount = words.length - index;
    const moreReserve =
      index < words.length - 1 ? measureColumns(`${gap}+${moreCount - 1} more`) : 0;

    if (shown.length > 0 && used + need + moreReserve > width) {
      hidden = moreCount;
      break;
    }
    shown.push({ word, gap: prefix });
    used += need;
  }

  return { shown, hidden, used };
}

/**
 * One line of active filter words, shared by the filter panel and the browse search bar
 * so active filters keep one meaning, one color (`ok` / `dangerText`), and `+N more` at 40 cols.
 */
export function ActiveFiltersStrip({
  words,
  width,
  plain,
  active,
  idPrefix,
  emptyLabel,
  plainEmptyLabel,
  plainPrefix = "Filters: ",
  trailingHint,
  onRemove,
}: {
  readonly words: readonly FilterWord[];
  readonly width: number;
  readonly plain: boolean;
  readonly active: boolean;
  readonly idPrefix: string;
  readonly emptyLabel?: string;
  readonly plainEmptyLabel?: string;
  readonly plainPrefix?: string;
  readonly trailingHint?: string;
  readonly onRemove: (word: FilterWord) => void;
}) {
  if (words.length === 0) {
    const label = plain ? plainEmptyLabel : emptyLabel;
    if (!label) return null;
    return (
      <Box height={1} flexShrink={0}>
        <Text color={palette.muted} wrap="truncate">
          {label}
        </Text>
      </Box>
    );
  }

  if (plain) {
    const prefixCols = measureColumns(plainPrefix);
    const { shown, hidden } = fitFilterWords(words, Math.max(8, width - prefixCols), ", ");
    const text = [
      shown.map(({ word }) => sanitizeTerminalText(word.label)).join(", "),
      hidden > 0 ? `+${hidden} more` : "",
    ]
      .filter(Boolean)
      .join(", ");
    return (
      <Box height={1} flexShrink={0}>
        <Text wrap="truncate">{truncateLine(`${plainPrefix}${text}`, width)}</Text>
      </Box>
    );
  }

  const gap = "   ";
  const { shown, hidden, used } = fitFilterWords(words, width, gap);
  const showHint =
    trailingHint && hidden === 0 && used + measureColumns(`${gap}${trailingHint}`) <= width;
  const maxSingleWord = Math.max(8, hidden > 0 ? width - 10 : width);

  return (
    <Box height={1} flexShrink={0} overflow="hidden">
      {shown.map(({ word, gap: prefix }) => {
        const excluded = word.label.startsWith("not ");
        return (
          <MouseTarget
            key={`${word.key}:${word.label}`}
            id={`${idPrefix}:${word.key}:${word.label}`}
            active={active}
            flexShrink={0}
            onClick={() => onRemove(word)}
            render={(hover) => (
              <Text>
                {prefix}
                <Text
                  bold={hover !== "idle"}
                  underline={hover !== "idle"}
                  color={
                    hover !== "idle" ? palette.accent : excluded ? palette.dangerText : palette.ok
                  }
                >
                  {truncateLine(sanitizeTerminalText(word.label), maxSingleWord)}
                </Text>
              </Text>
            )}
          />
        );
      })}
      {hidden > 0 ? <Text color={palette.muted}>{`${gap}+${hidden} more`}</Text> : null}
      {showHint ? <Text color={palette.muted}>{`${gap}${trailingHint}`}</Text> : null}
    </Box>
  );
}
