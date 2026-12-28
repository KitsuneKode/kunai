// Home: the title Enter plays, large, over a shelf of others
//
// Opens on the last thing watched, so the common case is one key. Arrows move
// between cards and shelves. Nothing on this screen moves by itself.

import type { SearchResult } from "@/domain/types";
import { detectImageCapability } from "@/image";
import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import type { PictureSlot } from "../poster-types";
import { measureColumns, truncateLine } from "../shell-text";
import { contentTintColor, palette } from "../shell-theme";
import { PosterOutput } from "../SixelPosterPane";
import type { BrowseShellOption } from "../types";
import { usePosterPreview } from "../use-poster-preview";
import type { HomeCard, HomePosition, HomeShelf } from "./home-shelves";
import { StageArt, stageArtBeside } from "./stage-art";
import { StageBar, StageButton, StageTabs } from "./stage-parts";
import { StageTitle } from "./stage-title";
import { useTitlePoster } from "./use-stage-artwork";

const POSTER_SLOTS = [
  "home-poster-0",
  "home-poster-1",
  "home-poster-2",
  "home-poster-3",
  "home-poster-4",
  "home-poster-5",
  "home-poster-6",
  "home-poster-7",
] as const satisfies readonly PictureSlot[];

/** Cells are about twice as tall as wide, and posters are 2:3. */
const POSTER_COLUMNS_PER_ROW = 4 / 3;
const POSTER_GAP = 2;

/** Height of the poster strip, or zero when the rows are needed for words. */
export function homePosterRows(rows: number): number {
  if (rows >= 32) return 11;
  if (rows >= 27) return 9;
  if (rows >= 23) return 7;
  return 0;
}

/** Cards are posters when any shelf has one and the terminal can draw it. */
export function homeUsesPosters(shelves: readonly HomeShelf[], rows: number): boolean {
  return (
    !plainModeEnabled() &&
    homePosterRows(rows) > 0 &&
    detectImageCapability().available &&
    shelves.some((shelf) => shelf.cards.some((card) => card.posterUrl))
  );
}

/** The catalog row behind a card, for the actions that need one. */
export function homeCardOption(card: HomeCard): BrowseShellOption<SearchResult> | undefined {
  if (!card.titleId) return undefined;
  const entry = card.run.kind === "title" ? card.run.entry : undefined;
  return {
    label: card.title,
    previewImageUrl: card.posterUrl,
    value: {
      id: card.titleId,
      type: card.titleType ?? "series",
      title: card.title,
      year: "",
      overview: "",
      posterPath: null,
      isAnime: entry?.mediaKind === "anime" || undefined,
      externalIds: entry?.externalIds,
    },
  };
}

/** First visible card, so the selected one is always on screen. */
export function firstVisibleCard(selected: number, count: number, visible: number): number {
  return Math.max(0, Math.min(selected - Math.floor(visible / 2), count - visible));
}

const cardColor = ({ kind }: HomeCard) => (kind ? contentTintColor(kind) : palette.accent);

function HomePoster({
  card,
  slot,
  rows,
  columns,
  selected,
  online,
}: {
  readonly card: HomeCard;
  readonly slot: PictureSlot;
  readonly rows: number;
  readonly columns: number;
  readonly selected: boolean;
  readonly online: boolean;
}) {
  const entry = card.run.kind === "title" ? card.run.entry : undefined;
  const posterUrl = useTitlePoster(
    { ...card, externalIds: entry?.externalIds, isAnime: entry?.mediaKind === "anime" },
    { online },
  );
  const { poster } = usePosterPreview(posterUrl, {
    rows,
    cols: columns,
    enabled: Boolean(posterUrl),
    variant: "preview",
    placementSlot: slot,
  });
  return (
    <Box flexDirection="column" width={columns} flexShrink={0}>
      <Box
        height={rows}
        width={columns}
        overflow="hidden"
        backgroundColor={poster.kind === "none" ? palette.surfaceElevated : undefined}
      >
        {poster.kind === "none" ? (
          <Box paddingX={1}>
            <Text wrap="wrap" color={selected ? palette.text : palette.muted}>
              {card.title}
            </Text>
          </Box>
        ) : (
          <PosterOutput poster={poster} />
        )}
      </Box>
      <Text color={cardColor(card)}>{selected ? "━".repeat(columns) : " "}</Text>
    </Box>
  );
}

function CardRow({
  card,
  selected,
  width,
}: {
  readonly card: HomeCard;
  readonly selected: boolean;
  readonly width: number;
}) {
  const note = [card.line, card.note].filter(Boolean).join(", ");
  const noteWidth = Math.min(measureColumns(note), Math.floor(width / 2));
  const titleWidth = Math.max(8, width - noteWidth - 4);
  const plain = plainModeEnabled();
  return (
    <Box width={width} backgroundColor={selected && !plain ? palette.surfaceActive : undefined}>
      <Text color={cardColor(card)}>{selected ? (plain ? "> " : "▌ ") : "  "}</Text>
      <Box width={titleWidth} flexShrink={0}>
        <Text bold={selected} color={palette.text}>
          {truncateLine(card.title, titleWidth - 1)}
        </Text>
      </Box>
      <Text color={palette.muted}>{truncateLine(note, noteWidth)}</Text>
    </Box>
  );
}

export function StageHome({
  shelves,
  position,
  width,
  rows,
  posters,
  art,
  online,
  active,
  onSelect,
  onRun,
  onOpen,
  onCategories,
}: {
  readonly shelves: readonly HomeShelf[];
  readonly position: HomePosition;
  /** Columns between the side margins. */
  readonly width: number;
  /** Rows between the search line and the key row. */
  readonly rows: number;
  /** The terminal can show artwork; otherwise cards are rows of text. */
  readonly posters: boolean;
  /** The wide picture of the card in focus, when it is not already behind the page. */
  readonly art?: string;
  readonly online: boolean;
  readonly active: boolean;
  readonly onSelect: (position: HomePosition) => void;
  readonly onRun: (card: HomeCard) => void;
  /** Right click: the title's page. */
  readonly onOpen: (card: HomeCard) => void;
  /** Quiet link beside the shelf tabs to browse by mood, genre or decade. */
  readonly onCategories?: () => void;
}) {
  const shelf = shelves[position.shelf];
  const card = shelf?.cards[position.card];
  if (!shelf || !card) return null;

  const posterRows = posters ? homePosterRows(rows) : 0;
  const posterColumns = Math.round(posterRows * POSTER_COLUMNS_PER_ROW);
  const visible =
    posterRows > 0
      ? Math.min(
          POSTER_SLOTS.length,
          Math.floor((width + POSTER_GAP) / (posterColumns + POSTER_GAP)),
        )
      : Math.max(1, Math.min(shelf.cards.length, rows - 11));
  const first = firstVisibleCard(position.card, shelf.cards.length, visible);
  const cards = shelf.cards.slice(first, first + visible);
  const shelfRows = posterRows > 0 ? posterRows + 3 : cards.length + 1;
  const { textWidth, ...picture } = stageArtBeside(art, width, rows - shelfRows - 1);
  const barWidth = Math.max(8, Math.min(30, textWidth - 16));
  const facts = [card.line, card.progress === undefined ? card.note : undefined].filter(Boolean);

  const press = (index: number, item: HomeCard) => {
    if (index === position.card) onRun(item);
    else onSelect({ shelf: position.shelf, card: index });
  };

  return (
    <Box flexDirection="column" flexGrow={1} justifyContent="space-between">
      <Box justifyContent="space-between">
        <Box flexDirection="column" width={textWidth}>
          <StageTitle title={card.title} width={textWidth} size={rows >= 30 ? 3 : 2} />
          {facts.length > 0 ? (
            <Text bold color={palette.text}>
              {truncateLine(facts.join("   "), textWidth)}
            </Text>
          ) : null}
          {card.progress === undefined ? null : (
            <Box>
              <StageBar share={card.progress} width={barWidth} tint={card.kind} />
              <Text color={palette.textDim}>{card.note ? `  ${card.note}` : ""}</Text>
            </Box>
          )}
          <Box marginTop={rows >= 18 ? 1 : 0}>
            <StageButton label={card.verb} active={active} />
          </Box>
        </Box>
        <StageArt {...picture} />
      </Box>

      <Box flexDirection="column">
        <Box justifyContent="space-between" flexShrink={0}>
          <StageTabs
            tabs={shelves}
            selected={shelf.id}
            active={active}
            width={onCategories && width >= 56 ? Math.max(24, width - 14) : width}
            onSelect={(id) =>
              onSelect({ shelf: shelves.findIndex((candidate) => candidate.id === id), card: 0 })
            }
          />
          {onCategories && width >= 56 && !plainModeEnabled() ? (
            <MouseTarget
              id="home:categories"
              active={active}
              flexShrink={0}
              onClick={onCategories}
              render={(state) => (
                <Text
                  color={state === "idle" ? palette.muted : palette.accent}
                  underline={state !== "idle"}
                >
                  Categories
                </Text>
              )}
            />
          ) : null}
        </Box>
        <Box
          marginTop={posterRows > 0 ? 1 : 0}
          flexDirection={posterRows > 0 ? "row" : "column"}
          columnGap={POSTER_GAP}
        >
          {cards.map((item, offset) => {
            const index = first + offset;
            const selected = index === position.card;
            return (
              <MouseTarget
                key={item.id}
                id={`home:card:${index}`}
                active={active}
                flexShrink={0}
                onHover={() => {
                  if (!selected) onSelect({ shelf: position.shelf, card: index });
                }}
                onClick={() => press(index, item)}
                onRightClick={() => {
                  onSelect({ shelf: position.shelf, card: index });
                  if (item.titleId) onOpen(item);
                }}
              >
                {posterRows > 0 ? (
                  <HomePoster
                    card={item}
                    slot={POSTER_SLOTS[offset] ?? "home-poster-0"}
                    rows={posterRows}
                    columns={posterColumns}
                    selected={selected}
                    online={online}
                  />
                ) : (
                  <CardRow card={item} selected={selected} width={width} />
                )}
              </MouseTarget>
            );
          })}
        </Box>
      </Box>
    </Box>
  );
}
