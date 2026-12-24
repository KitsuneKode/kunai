// Search results: titles on the left, the one in focus on the right
//
// Each result takes two lines: what it is called, then what it is. The kind
// carries its own colour because in a mixed list the kind is the data.

import { isAnimeContent } from "@/domain/media/content-kind";
import type { SearchResult } from "@/domain/types";
import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { measureColumns, sanitizeTerminalText, truncateLine, wrapText } from "../shell-text";
import { contentTintColor, palette } from "../shell-theme";
import type { BrowseShellOption } from "../types";
import { StageArt, stageArtRows } from "./stage-art";
import { supportsStageBackdrop } from "./stage-backdrop";
import { useStageState } from "./stage-store";
import { StageTitle } from "./stage-title";

/**
 * After the kind: why it is suggested, then the facts. A tight row leaves out
 * the facts, then says "Like Breaking Bad", rather than cut a word in half.
 */
function secondLine({ reason, facts }: ResultRow, width: number): string {
  if (!reason) {
    // Whole facts only, the last one first to go.
    let shown = facts;
    while (measureColumns(shown) + 2 > width && shown.includes(", ")) {
      shown = shown.slice(0, shown.lastIndexOf(", "));
    }
    return shown ? `  ${shown}` : "";
  }
  const forms = [reason, reason.replace(/^Because you \w+ /, "Like ")].flatMap((text) => [
    ...(facts ? [`  ${text}  ${facts}`] : []),
    `  ${text}`,
  ]);
  return forms.find((text) => measureColumns(text) <= width) ?? forms.at(-1) ?? "";
}

/** Two lines of text, and a gap once there is room to breathe. */
export function resultRowHeight(rows: number): 2 | 3 {
  return rows >= 26 ? 3 : 2;
}

export type ResultRow = {
  readonly title: string;
  readonly original?: string;
  readonly year?: string;
  readonly kind: string;
  readonly tint: "anime" | "series" | "movie" | "video";
  /** Why Kunai suggests it, said before the facts. */
  readonly reason?: string;
  readonly facts: string;
};

const VIDEO_KINDS = new Set(["Video", "Playlist", "Channel", "Short"]);

export function toResultRow(option: BrowseShellOption<unknown>, saved?: boolean): ResultRow {
  // SAFETY: browse options carry a SearchResult or a test double of one; every field is optional here.
  const value = (option.value ?? {}) as Partial<SearchResult>;
  const title = sanitizeTerminalText(option.previewTitle ?? option.label);
  const [first, ...rest] = option.previewMeta ?? [];
  const video = first !== undefined && VIDEO_KINDS.has(first);
  const anime = first === "Anime" || isAnimeContent(value);
  const tint = video ? "video" : anime ? "anime" : value.type === "movie" ? "movie" : "series";
  const kind = video ? (first ?? "Video") : anime ? "Anime" : tint === "movie" ? "Film" : "Series";
  const year = value.year && value.year !== "?" && !video ? value.year : undefined;
  const native = value.titleAliases?.find((alias) => alias.kind === "native")?.value;
  return {
    title,
    original: native && native !== title ? sanitizeTerminalText(native) : undefined,
    year,
    kind,
    tint,
    reason: value.pickReason ? sanitizeTerminalText(value.pickReason) : undefined,
    facts: [
      ...rest
        .filter((fact) => fact !== value.year && fact !== "[wl]")
        .map((fact) => fact.replace(/^(\d+(?:\.\d)?)\/10 TMDB$/, "★ $1")),
      (saved ?? option.previewBadge === "wl") ? "Saved" : undefined,
    ]
      .filter((fact): fact is string => Boolean(fact))
      .map(sanitizeTerminalText)
      .join(", "),
  };
}

function ResultLine({
  row,
  selected,
  favorite,
  width,
  gap,
}: {
  readonly row: ResultRow;
  readonly selected: boolean;
  readonly favorite: boolean;
  readonly width: number;
  readonly gap: boolean;
}) {
  const plain = plainModeEnabled();
  const mark = selected ? (plain ? "> " : "▌ ") : "  ";
  const tint = contentTintColor(row.tint);
  const end = [favorite ? (plain ? "favorite" : "♥") : "", row.year ?? ""]
    .filter(Boolean)
    .join(" ");
  // Two columns before it, and one after, so it does not touch the edge of the highlight.
  const endWidth = end ? measureColumns(end) + 3 : 0;
  const nameWidth = Math.max(8, width - 2 - endWidth);
  const title = truncateLine(row.title, nameWidth);
  const spare = nameWidth - measureColumns(title) - 2;
  const original = row.original && measureColumns(row.original) <= spare ? row.original : undefined;
  const ground = selected && !plain ? palette.surfaceActive : undefined;
  // What you have seen is said in the colour of "done", wherever it stands in the line.
  const said = secondLine(row, width - 2 - measureColumns(row.kind));
  const [words = "", done, ...rest] = said.split(/(\bWatched\b[^,]*)/);
  const after = rest.join("");
  const pad = nameWidth - measureColumns(title) - (original ? measureColumns(original) + 2 : 0);
  return (
    <Box flexDirection="column" flexShrink={0} marginBottom={gap ? 1 : 0}>
      <Box width={width} backgroundColor={ground}>
        <Box flexShrink={0}>
          <Text color={tint}>{mark}</Text>
        </Box>
        <Text wrap="truncate" color={palette.muted}>
          <Text bold color={palette.text}>
            {title}
          </Text>
          {original ? `  ${original}` : ""}
          {" ".repeat(Math.max(0, pad))}
          {end ? `  ${end} ` : ""}
        </Text>
      </Box>
      <Box width={width} backgroundColor={ground}>
        <Box flexShrink={0}>
          <Text color={tint}>{mark}</Text>
        </Box>
        <Text wrap="truncate" color={palette.textDim}>
          <Text color={tint}>{row.kind}</Text>
          {words}
          {done ? <Text color={palette.ok}>{done}</Text> : null}
          {after}
        </Text>
      </Box>
    </Box>
  );
}

export function StageResults<T>({
  options,
  first,
  selectedIndex,
  total,
  listFocused,
  width,
  rows,
  split,
  art,
  synopsis,
  active,
  isFavorite,
  isSaved,
  onWheel,
  onRowHover,
  onRowClick,
  onRowOpen,
}: {
  /** The visible window, starting at `first`. */
  readonly options: readonly BrowseShellOption<T>[];
  readonly first: number;
  readonly selectedIndex: number;
  readonly total: number;
  readonly listFocused: boolean;
  readonly width: number;
  readonly rows: number;
  /** Room for a second column. */
  readonly split: boolean;
  /** The wide picture, when it is not already behind the list. */
  readonly art?: string;
  readonly synopsis?: string;
  readonly active: boolean;
  readonly isFavorite?: (value: T) => boolean;
  readonly isSaved?: (value: T) => boolean;
  readonly onWheel: (direction: "up" | "down") => void;
  readonly onRowHover: (index: number) => void;
  readonly onRowClick: (index: number) => void;
  /** Right click: the title's page, with everything that can be done with it. */
  readonly onRowOpen: (index: number) => void;
}) {
  const listWidth = split ? Math.floor(width * 0.5) : width;
  const sideWidth = Math.max(0, width - listWidth - 4);
  const artRows = split && art ? stageArtRows(sideWidth, rows - 8) : 0;
  const gap = resultRowHeight(rows) === 3;
  const selected = options[selectedIndex - first];
  const row = selected ? toResultRow(selected) : undefined;
  const below = total - first - options.length;
  const plain = plainModeEnabled();
  // Over a picture the words sit at its foot; on a flat ground they start level with the list.
  // A picture on its way counts, or the words would jump down when it lands.
  const { picture } = useStageState();
  const atFoot = picture || (supportsStageBackdrop() && Boolean(selected?.previewImageUrl));
  const more = [first > 0 ? `${first} above` : "", below > 0 ? `${below} more` : ""]
    .filter(Boolean)
    .join(", ");

  return (
    <Box flexGrow={1} justifyContent="space-between" overflow="hidden">
      <Box flexDirection="column" width={listWidth} flexShrink={0}>
        {plain ? (
          <Text>{`Results list, ${selectedIndex + 1} of ${total}${listFocused ? "" : ", search focused"}`}</Text>
        ) : null}
        {options.map((option, offset) => {
          const index = first + offset;
          return (
            <MouseTarget
              key={`${option.label}-${option.detail ?? ""}-${index}`}
              id={`browse:row:${index}`}
              active={active}
              onWheel={onWheel}
              onHover={() => onRowHover(index)}
              onClick={() => onRowClick(index)}
              onRightClick={() => onRowOpen(index)}
              flexShrink={0}
            >
              <ResultLine
                row={toResultRow(option, isSaved?.(option.value))}
                selected={listFocused && index === selectedIndex}
                favorite={isFavorite?.(option.value) ?? false}
                width={listWidth}
                gap={gap}
              />
            </MouseTarget>
          );
        })}
        {more ? <Text color={palette.muted}>{`  ${more}`}</Text> : null}
      </Box>
      {split && row ? (
        <Box
          flexDirection="column"
          width={sideWidth}
          justifyContent={atFoot ? "flex-end" : "flex-start"}
          flexShrink={0}
        >
          <StageArt url={art} columns={sideWidth} rows={artRows} />
          {measureColumns(row.title) <= sideWidth ? (
            <StageTitle title={row.title} width={sideWidth} />
          ) : (
            wrapText(row.title, sideWidth, 3).map((line) => (
              <Text key={line} bold color={palette.text}>
                {line}
              </Text>
            ))
          )}
          {synopsis
            ? wrapText(sanitizeTerminalText(synopsis), Math.min(46, sideWidth), 4).map((line) => (
                <Text key={line} color={palette.text}>
                  {line}
                </Text>
              ))
            : null}
        </Box>
      ) : null}
    </Box>
  );
}
