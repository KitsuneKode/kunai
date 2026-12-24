import { describe, expect, test } from "bun:test";

import {
  buildRootGenericPickerOptions,
  getRootOverlayResetKey,
  getRootOverlayTitle,
} from "@/app-shell/root-overlay-model";
import type { SessionState } from "@/domain/session/SessionState";

describe("root overlay picker model", () => {
  test("the guide and what is new do not share a place or a note", () => {
    expect(getRootOverlayResetKey({ type: "guide" })).not.toBe(
      getRootOverlayResetKey({ type: "guide", view: "new" }),
    );
  });

  test("preserves preview image URLs for root-owned media pickers", () => {
    const options = buildRootGenericPickerOptions({
      type: "episode_picker",
      season: 1,
      options: [
        {
          value: "1",
          label: "Episode 1",
          detail: "2008-01-20",
          previewImageUrl: "/still.jpg",
        },
      ],
    });

    expect(options[0]?.previewImageUrl).toBe("/still.jpg");
  });

  test("the episode picker is named for the task", () => {
    // SAFETY: the title branch reads only the current title.
    const state = { currentTitle: { name: "Frieren: Beyond Journey's End" } } as SessionState;
    const overlay = { type: "episode_picker" as const, season: 2, options: [] };
    expect(getRootOverlayTitle(overlay, state)).toBe("Choose episode");
  });
});
