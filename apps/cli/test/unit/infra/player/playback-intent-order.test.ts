import { expect, test } from "bun:test";

import type { Logger } from "@/infra/logger/Logger";
import { PlayerControlServiceImpl } from "@/infra/player/PlayerControlServiceImpl";

import { testDouble } from "../../../harness/test-double";

test.each([
  ["stopCurrentPlayback", "stop"],
  ["returnToSearchFromPlayback", "back-to-search"],
  ["cycleAudioCurrentPlayback", "cycle-audio"],
  ["cycleSourceCurrentPlayback", "cycle-source"],
] as const)("navigation in the same input burst cannot overwrite %s", async (method, action) => {
  const service = new PlayerControlServiceImpl({
    logger: testDouble<Logger>({ info() {} }),
    diagnostics: { record() {} },
  });
  service.setActive({ id: "mpv", async stop() {}, async stopCurrentFile() {} });
  service.setEpisodeNavigationAvailability({ hasPrevious: true, hasNext: true });

  await Promise.all([
    service.nextCurrentPlayback(),
    service.previousCurrentPlayback(),
    service[method](),
  ]);

  expect(service.consumeLastAction()).toBe(action);
});
