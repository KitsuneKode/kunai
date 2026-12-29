import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { pickNextFocusable, playerShortcut, shouldNavigateKey } from "@/app/serve/web/keys.js";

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

  test("maps space, arrows, media keys, and back for the player", () => {
    expect(playerShortcut(" ")).toBe("toggle");
    expect(playerShortcut("MediaPlayPause")).toBe("toggle");
    expect(playerShortcut("ArrowLeft")).toBe("back10");
    expect(playerShortcut("MediaRewind")).toBe("back10");
    expect(playerShortcut("ArrowRight")).toBe("forward10");
    expect(playerShortcut("MediaFastForward")).toBe("forward10");
    expect(playerShortcut("ArrowUp")).toBe("volUp");
    expect(playerShortcut("ArrowDown")).toBe("volDown");
    expect(playerShortcut("MediaTrackNext")).toBe("next");
    expect(playerShortcut("MediaTrackPrevious")).toBe("prev");
    expect(playerShortcut("BrowserBack")).toBe("close");
    expect(playerShortcut("Escape")).toBe("close");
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
