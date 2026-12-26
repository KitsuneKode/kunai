import { describe, expect, test } from "bun:test";

import { createInitialState, type SessionState } from "@/domain/session/SessionState";
import type { ActivePlayerControl } from "@/infra/player/PlayerControlService";
import { DEFAULT_CONFIG } from "@/services/persistence/ConfigService";
import {
  createSessionWatchTogether,
  type SessionDeps,
} from "@/services/together/session-watch-together";

const LANGUAGE = { audio: "original", subtitle: "en" };
const ROOM = { name: "night", server: "example.test:8999", wait: true };

function session(change: Partial<SessionState> = {}, active: ActivePlayerControl | null = null) {
  const did: string[] = [];
  const state = {
    ...createInitialState("a", "b", { anime: LANGUAGE, series: LANGUAGE, movie: LANGUAGE }),
    ...change,
  };
  const deps: SessionDeps = {
    stateManager: {
      getState: () => state,
      dispatch: (event) => {
        did.push(event.type);
      },
    },
    playerControl: {
      getActive: () => active,
      selectCurrentPlaybackEpisode: async () => true,
    },
    config: { getRaw: () => DEFAULT_CONFIG },
    logger: { debug: () => {} },
    supported: true,
    ask: async (room) => {
      did.push(`ask ${room.name}`);
    },
    open: () => {},
  };
  return { together: createSessionWatchTogether(deps), did };
}

describe("a room in this session", () => {
  test("an invite is asked about once", async () => {
    const { together, did } = session();
    await together.answerInvite();
    together.invite(ROOM);
    await together.answerInvite();
    await together.answerInvite();
    expect(did).toEqual(["ask night"]);
  });

  test("nothing is joined and nothing starts early without one", () => {
    const { together } = session({ currentTitle: { id: "1", type: "movie", name: "Dune" } });
    expect(together.getState()).toBeNull();
    expect(together.startHere()).toBeNull();
  });
});
