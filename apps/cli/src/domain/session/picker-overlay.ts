// What a picker overlay carries: its rows, and where the reader is in them

import type { EpisodePickerOption } from "@/domain/types";

export interface OverlayPickerOption {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
  readonly previewBody?: string;
  readonly previewImageUrl?: string;
  readonly tone?: "neutral" | "info" | "success" | "warning" | "error";
  readonly badge?: string;
}

export type PickerOverlayState = {
  readonly id?: string;
  readonly options: readonly OverlayPickerOption[];
  readonly selectedIndex?: number;
  readonly filterQuery?: string;
  /** Said when there is nothing to pick from. */
  readonly emptyMessage?: string;
  /** Episodes only: the opener answers the switch-season value with the seasons. */
  readonly canSwitchSeason?: boolean;
  /** Episodes only: the source's own list, when it is not the one that is playing. */
  readonly sourceEpisodes?: readonly EpisodePickerOption[];
};
