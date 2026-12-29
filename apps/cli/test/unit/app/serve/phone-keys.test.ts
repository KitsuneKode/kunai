import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  pickNextFocusable,
  playerShortcut,
  resolvePlayerKeyAction,
  shouldNavigateKey,
} from "@/app/serve/web/keys.js";

describe("TV remote and keyboard navigation", () => {
  test("moves focus spatially across a grid in all four directions", () => {
    const a = { id: "a" };
    const b = { id: "b" };
    const c = { id: "c" };
    const d = { id: "d" };
    const layout = [
      { item: a, rect: { left: 0, top: 0, width: 100, height: 100 } },
      { item: b, rect: { left: 120, top: 0, width: 100, height: 100 } },
      { item: c, rect: { left: 0, top: 120, width: 100, height: 100 } },
      { item: d, rect: { left: 120, top: 120, width: 100, height: 100 } },
    ];
    expect(pickNextFocusable(layout[0]!.rect, layout.slice(1), "ArrowRight")).toBe(b);
    expect(pickNextFocusable(layout[0]!.rect, layout.slice(1), "ArrowDown")).toBe(c);
    expect(pickNextFocusable(layout[3]!.rect, layout.slice(0, 3), "ArrowLeft")).toBe(c);
    expect(pickNextFocusable(layout[3]!.rect, layout.slice(0, 3), "ArrowUp")).toBe(b);
    expect(pickNextFocusable(layout[0]!.rect, layout.slice(1), "ArrowLeft")).toBeNull();
  });

  test("maps space, media keys, keyboard volume keys, and back for the player", () => {
    expect(playerShortcut(" ")).toBe("toggle");
    expect(playerShortcut("MediaPlayPause")).toBe("toggle");
    expect(playerShortcut("ArrowLeft")).toBe("back10");
    expect(playerShortcut("MediaRewind")).toBe("back10");
    expect(playerShortcut("ArrowRight")).toBe("forward10");
    expect(playerShortcut("MediaFastForward")).toBe("forward10");
    // Volume stays on keyboards / hardware volume keys, never hijacking TV D-pad vertical arrows.
    expect(playerShortcut("ArrowUp")).toBeNull();
    expect(playerShortcut("ArrowDown")).toBeNull();
    expect(playerShortcut("+")).toBe("volUp");
    expect(playerShortcut("=")).toBe("volUp");
    expect(playerShortcut("AudioVolumeUp")).toBe("volUp");
    expect(playerShortcut("-")).toBe("volDown");
    expect(playerShortcut("_")).toBe("volDown");
    expect(playerShortcut("AudioVolumeDown")).toBe("volDown");
    expect(playerShortcut("MediaTrackNext")).toBe("next");
    expect(playerShortcut("MediaTrackPrevious")).toBe("prev");
    expect(playerShortcut("BrowserBack")).toBe("close");
    expect(playerShortcut("Escape")).toBe("close");
  });

  test("player arrows navigate controls when controls show or a control is focused, and seek only when video alone has focus", () => {
    // 1. Controls showing -> all four arrows yield to spatial focus navigation.
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      expect(
        resolvePlayerKeyAction({
          key,
          controlsVisible: true,
          videoFocused: true,
          controlFocused: false,
          videoReady: true,
          locked: false,
        }),
      ).toBeNull();
    }

    // 2. A control button is focused (even if transport is asleep) -> all four arrows navigate.
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      expect(
        resolvePlayerKeyAction({
          key,
          controlsVisible: false,
          videoFocused: false,
          controlFocused: true,
          videoReady: true,
          locked: false,
        }),
      ).toBeNull();
    }

    // 3. Failure screen (video not ready) -> arrows navigate to Try again / Close, keyboard volume ignored.
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "+", "-"]) {
      expect(
        resolvePlayerKeyAction({
          key,
          controlsVisible: false,
          videoFocused: false,
          controlFocused: true,
          videoReady: false,
          locked: false,
        }),
      ).toBeNull();
    }
    expect(
      resolvePlayerKeyAction({
        key: "Escape",
        controlsVisible: false,
        videoFocused: false,
        controlFocused: true,
        videoReady: false,
        locked: false,
      }),
    ).toBe("close");

    // 4. Video alone has focus and controls are asleep -> Left/Right seek, Up/Down navigate to controls, Enter toggles.
    expect(
      resolvePlayerKeyAction({
        key: "ArrowLeft",
        controlsVisible: false,
        videoFocused: true,
        controlFocused: false,
        videoReady: true,
        locked: false,
      }),
    ).toBe("back10");
    expect(
      resolvePlayerKeyAction({
        key: "ArrowRight",
        controlsVisible: false,
        videoFocused: true,
        controlFocused: false,
        videoReady: true,
        locked: false,
      }),
    ).toBe("forward10");
    expect(
      resolvePlayerKeyAction({
        key: "ArrowUp",
        controlsVisible: false,
        videoFocused: true,
        controlFocused: false,
        videoReady: true,
        locked: false,
      }),
    ).toBeNull();
    expect(
      resolvePlayerKeyAction({
        key: "ArrowDown",
        controlsVisible: false,
        videoFocused: true,
        controlFocused: false,
        videoReady: true,
        locked: false,
      }),
    ).toBeNull();
    expect(
      resolvePlayerKeyAction({
        key: "Enter",
        controlsVisible: false,
        videoFocused: true,
        controlFocused: false,
        videoReady: true,
        locked: false,
      }),
    ).toBe("toggle");

    // 5. Keyboard volume keys still adjust volume while video is ready.
    expect(
      resolvePlayerKeyAction({
        key: "+",
        controlsVisible: true,
        videoFocused: false,
        controlFocused: true,
        videoReady: true,
        locked: false,
      }),
    ).toBe("volUp");
    expect(
      resolvePlayerKeyAction({
        key: "-",
        controlsVisible: false,
        videoFocused: true,
        controlFocused: false,
        videoReady: true,
        locked: false,
      }),
    ).toBe("volDown");
  });

  test("arrow keys escape single-line inputs and selects so TV remotes are never trapped", () => {
    const emptySearch = {
      tagName: "INPUT",
      type: "search",
      value: "",
      selectionStart: 0,
      selectionEnd: 0,
    };
    expect(shouldNavigateKey(emptySearch, "ArrowUp")).toBe(true);
    expect(shouldNavigateKey(emptySearch, "ArrowDown")).toBe(true);
    expect(shouldNavigateKey(emptySearch, "ArrowRight")).toBe(true);
    expect(shouldNavigateKey(emptySearch, "ArrowLeft")).toBe(true);

    const midText = {
      tagName: "INPUT",
      type: "search",
      value: "dune",
      selectionStart: 2,
      selectionEnd: 2,
    };
    expect(shouldNavigateKey(midText, "ArrowUp")).toBe(true);
    expect(shouldNavigateKey(midText, "ArrowDown")).toBe(true);
    expect(shouldNavigateKey(midText, "ArrowLeft")).toBe(false);
    expect(shouldNavigateKey(midText, "ArrowRight")).toBe(false);

    const select = { tagName: "SELECT" };
    expect(shouldNavigateKey(select, "ArrowUp")).toBe(true);
    expect(shouldNavigateKey(select, "ArrowDown")).toBe(true);
    expect(shouldNavigateKey(select, "ArrowLeft")).toBe(false);
  });

  test("Android manifest declares Leanback launcher, banner, and optional touchscreen", () => {
    const manifestPath = resolve(import.meta.dir, "../../../../../android/AndroidManifest.xml");
    const manifest = readFileSync(manifestPath, "utf8");
    expect(manifest).toContain("android.intent.category.LEANBACK_LAUNCHER");
    expect(manifest).toContain('android:banner="@drawable/banner"');
    expect(manifest).toContain(
      '<uses-feature android:name="android.hardware.touchscreen" android:required="false" />',
    );
    expect(manifest).toContain(
      '<uses-feature android:name="android.software.leanback" android:required="false" />',
    );
  });
});
