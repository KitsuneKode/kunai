import type { OverlayPickerOption, PickerModalOverlayState } from "@/domain/session/SessionState";
import type { SessionStateManager } from "@/domain/session/SessionStateManager";
import type { EpisodePickerOption } from "@/domain/types";

type PickerOverlayInputBase = {
  readonly options: readonly OverlayPickerOption[];
  readonly selectedIndex?: number;
  readonly filterQuery?: string;
  readonly emptyMessage?: string;
};

type PickerOverlayInput =
  | ({ readonly type: "subtitle_picker" } & PickerOverlayInputBase)
  | ({
      readonly type: "season_picker";
      readonly currentSeason: number;
      readonly initialIndex?: number;
    } & PickerOverlayInputBase)
  | ({
      readonly type: "episode_picker";
      readonly season: number;
      readonly initialIndex?: number;
      readonly canSwitchSeason?: boolean;
      readonly sourceEpisodes?: readonly EpisodePickerOption[];
    } & PickerOverlayInputBase)
  | ({ readonly type: "recommendation_picker" } & PickerOverlayInputBase);

export type SessionPickerOverlay = PickerModalOverlayState;

/**
 * Reserved episode-picker resolution: the user pressed Tab to switch seasons.
 * Callers that open an episode picker should treat this value as "open the
 * season picker and re-open episodes", never as an episode number. Callers
 * that don't know it fail safe: it decodes as no valid episode → cancel.
 */
export const EPISODE_PICKER_SWITCH_SEASON = "__kunai:switch-season__";

/**
 * Decode a picker result value into an episode/season number. Reserved tokens
 * (switch-season), empty strings, and non-numeric payloads are not episodes —
 * they cancel instead of becoming NaN or episode 1 downstream.
 */
export function parsePickerValue(value: string | null | undefined): number | null {
  if (!value || !/^-?\d+$/.test(value.trim())) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

let pickerSequence = 0;

export function createSessionPickerId(prefix: string): string {
  pickerSequence += 1;
  return `${prefix}:${pickerSequence}`;
}

export function openSessionPicker(
  stateManager: SessionStateManager,
  picker: PickerOverlayInput & { readonly id?: string },
): Promise<string | null> {
  const id = picker.id ?? createSessionPickerId(picker.type);
  stateManager.dispatch({
    type: "OPEN_PICKER",
    picker: { ...picker, id } as SessionPickerOverlay,
  });
  return waitForSessionPicker(stateManager, id);
}

export function waitForSessionPicker(
  stateManager: SessionStateManager,
  id: string,
): Promise<string | null> {
  const current = stateManager.getState().pickerResult;
  if (current?.id === id) {
    return Promise.resolve(current.type === "selected" ? current.value : null);
  }

  return new Promise<string | null>((resolve) => {
    const unsubscribe = stateManager.subscribe((state) => {
      const result = state.pickerResult;
      if (result?.id !== id) return;
      unsubscribe();
      resolve(result.type === "selected" ? result.value : null);
    });
  });
}
