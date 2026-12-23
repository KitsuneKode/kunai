import { expect, test } from "bun:test";

import { defaultPlaylistNameSuggestion } from "@/app-shell/workflows/playlist-name-prompt";

test("a new playlist is named after the day", () => {
  expect(defaultPlaylistNameSuggestion(new Date(2030, 4, 9))).toMatch(/^Playlist, .*9/);
});
