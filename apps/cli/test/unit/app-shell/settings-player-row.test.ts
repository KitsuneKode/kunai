import { expect, test } from "bun:test";

import { playerOptions } from "@/app-shell/settings/registry/playback";

test("Settings offers every player on every system, and says YouTube stays in mpv", () => {
  for (const platform of ["android", "linux", "darwin", "win32"] as const) {
    expect(playerOptions(platform).map((option) => option.value)).toEqual(["auto", "mpv", "vlc"]);
  }
  expect(playerOptions("linux").at(-1)?.detail).toContain("YouTube");
});
