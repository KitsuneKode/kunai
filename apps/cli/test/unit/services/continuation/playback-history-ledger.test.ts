import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { ActivePlaybackCheckpoint } from "@/services/continuation/active-playback-checkpoint";
import { PlaybackHistoryLedger } from "@/services/continuation/playback-history-ledger";
import { HistoryRepository, PlaybackEventRepository } from "@kunai/storage";

import { createTempStoreRegistry } from "../../../helpers/temp-store";

const stores = createTempStoreRegistry();

afterEach(() => {
  setSystemTime();
  stores.cleanup();
});

const CONTEXT = {
  title: { id: "show-1", kind: "series" as const, title: "Demo Show" },
  episode: { season: 1, episode: 3 },
  mediaKind: "series" as const,
};

function makeHarness(): {
  ledger: PlaybackHistoryLedger;
  history: HistoryRepository;
  active: ActivePlaybackCheckpoint;
} {
  const dir = stores.dir("ledger-discard");
  const db = stores.db(dir);
  const history = new HistoryRepository(db);
  const events = new PlaybackEventRepository(db);
  return {
    ledger: new PlaybackHistoryLedger(history, events),
    history,
    active: new ActivePlaybackCheckpoint(),
  };
}

test("rejected short session cannot be flushed on shutdown", () => {
  const { ledger, history, active } = makeHarness();
  ledger.start(CONTEXT, 0);
  ledger.onProgress(4, 1400);
  const unregister = active.register(() => ledger.checkpoint());
  ledger.discard();
  unregister();
  active.flush();
  expect(history.listAllProgress()).toEqual([]);
});

test("discard is idempotent and clears state even if flush still holds a callback", () => {
  const { ledger, history, active } = makeHarness();
  ledger.start(CONTEXT, 0);
  ledger.onProgress(4, 1400);
  active.register(() => ledger.checkpoint());
  ledger.discard();
  ledger.discard();
  active.flush();
  expect(history.listAllProgress()).toEqual([]);
});

describe("one episode on two screens", () => {
  const at = (minute: number) =>
    setSystemTime(new Date(Date.UTC(2026, 11, 25, 10, 0, 0) + minute * 60_000));
  const end = (positionSeconds: number, completed = false) => ({
    positionSeconds,
    durationSeconds: 1400,
    completed,
  });

  /** Left at 10 minutes on one screen, then watched to the end on another. */
  function finishedElsewhere(leave: (ledger: PlaybackHistoryLedger) => void) {
    const { ledger, history } = makeHarness();
    at(0);
    ledger.start(CONTEXT, 0);
    at(10);
    ledger.onProgress(600, 1400);
    leave(ledger);
    at(30);
    history.upsertProgress({ ...CONTEXT, ...end(1400, true) });
    at(60);
    return { ledger, place: () => history.getProgress(CONTEXT.title, CONTEXT.episode) };
  }

  test("closing the player that was left paused keeps the newer place", () => {
    const { ledger, place } = finishedElsewhere((left) => left.onPaused(600, 1400));
    ledger.onProgress(600, 1400);
    ledger.onPaused(600, 1400); // A second pause when the abandoned screen goes into the background.
    ledger.checkpoint();
    ledger.finalize(end(600));
    expect(place()).toMatchObject({ positionSeconds: 1400, completed: true });
  });

  test("a delayed first pause cannot displace progress saved elsewhere", () => {
    const { ledger, place } = finishedElsewhere(() => {});
    ledger.onPaused(600, 1400);
    ledger.finalize(end(600));
    expect(place()).toMatchObject({ positionSeconds: 1400, completed: true });
  });

  test("so does ending one that went away without a word", () => {
    const { ledger, place } = finishedElsewhere(() => {});
    ledger.finalize(end(600));
    expect(place()).toMatchObject({ positionSeconds: 1400, completed: true });
  });

  test("playing on from there is a newer watch, and is saved", () => {
    const { ledger, place } = finishedElsewhere((left) => left.onPaused(600, 1400));
    ledger.onResumed(600, 1400);
    ledger.onProgress(700, 1400);
    ledger.finalize(end(710));
    expect(place()).toMatchObject({ positionSeconds: 710, completed: false });
  });
});
