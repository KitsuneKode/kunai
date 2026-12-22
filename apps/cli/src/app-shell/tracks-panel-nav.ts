// Where the cursor is in the tracks list. ←→ changes the kind of thing,
// ↑↓ the choice. Pure: the panel and the key handler share it.

import { isFavoriteSource, sortByFavorites } from "@/domain/playback/source-name";
import type {
  TrackCapability,
  TrackCapabilityGroup,
  TrackCapabilitySection,
} from "@/domain/playback/track-capabilities";

export type TracksNavState = {
  readonly sectionIndex: number;
  readonly optionIndex: number;
};

export type TracksMove = "up" | "down" | "left" | "right";

/** The rows as shown: favorite servers first, everything else as it came. */
export function trackRows(
  group: TrackCapabilityGroup | undefined,
  favorites: readonly string[],
): readonly TrackCapability[] {
  if (!group) return [];
  return group.section === "source"
    ? sortByFavorites(group.rows, favorites, (row) => row.label)
    : group.rows;
}

export function isFavoriteTrack(row: TrackCapability, favorites: readonly string[]): boolean {
  return row.section === "source" && isFavoriteSource(favorites, row.label);
}

/** A section opens on what is playing now. */
export function openTracksSection(
  groups: readonly TrackCapabilityGroup[],
  sectionIndex: number,
  favorites: readonly string[],
): TracksNavState {
  const index = Math.max(0, Math.min(sectionIndex, groups.length - 1));
  const playing = trackRows(groups[index], favorites).findIndex((row) => row.selected);
  return { sectionIndex: index, optionIndex: Math.max(0, playing) };
}

export function openTracks(
  groups: readonly TrackCapabilityGroup[],
  favorites: readonly string[],
  section?: TrackCapabilitySection,
): TracksNavState {
  const asked = groups.findIndex((group) => group.section === section);
  const useful = groups.findIndex((group) => group.selectable);
  return openTracksSection(groups, asked >= 0 ? asked : Math.max(0, useful), favorites);
}

export function moveInTracks(
  state: TracksNavState,
  move: TracksMove,
  groups: readonly TrackCapabilityGroup[],
  favorites: readonly string[],
): TracksNavState {
  if (groups.length === 0) return state;
  if (move === "left" || move === "right") {
    const next = (state.sectionIndex + (move === "left" ? -1 : 1) + groups.length) % groups.length;
    return openTracksSection(groups, next, favorites);
  }
  const last = Math.max(0, (groups[state.sectionIndex]?.rows.length ?? 0) - 1);
  const optionIndex = Math.max(0, Math.min(last, state.optionIndex + (move === "up" ? -1 : 1)));
  return { ...state, optionIndex };
}

/** ←→ or Tab for the kind, ↑↓ or j and k for the choice. */
export function tracksMoveFor(
  input: string,
  key: {
    readonly upArrow?: boolean;
    readonly downArrow?: boolean;
    readonly leftArrow?: boolean;
    readonly rightArrow?: boolean;
    readonly tab?: boolean;
    readonly shift?: boolean;
  },
): TracksMove | null {
  if (key.leftArrow || (key.tab && key.shift)) return "left";
  if (key.rightArrow || key.tab) return "right";
  if (key.upArrow || input === "k") return "up";
  if (key.downArrow || input === "j") return "down";
  return null;
}
