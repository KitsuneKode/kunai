import { expect, test } from "bun:test";

import { resolveRootShellSurface } from "@/app-shell/root-shell-state";
import { presentSessionFailure } from "@/app/session/present-session-failure";
import { createError } from "@/domain/errors";
import { SessionStateManagerImpl } from "@/domain/session/SessionStateManager";

const logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  fatal: () => {},
  child: () => logger,
};

const ERROR = createError("PROVIDER_UNAVAILABLE", "The source is gone.");

function loadingSession() {
  const stateManager = new SessionStateManagerImpl({ logger });
  stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "loading" });
  return stateManager;
}

test("a playback phase that gave up replaces the finding screen with the reason", async () => {
  const stateManager = loadingSession();
  const decision = presentSessionFailure({ stateManager }, new AbortController().signal, ERROR);

  const state = stateManager.getState();
  expect(state.playbackError).toBe("The source is gone.");
  expect(resolveRootShellSurface(state, { hasRootContent: false, hasMountedScreen: false })).toBe(
    "error",
  );

  stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "idle" });
  expect(await decision).toBe("dismiss");
});

test("try again on that screen asks the session to replay the episode", async () => {
  const stateManager = loadingSession();
  const decision = presentSessionFailure({ stateManager }, new AbortController().signal, ERROR);
  stateManager.dispatch({ type: "SET_PLAYBACK_STATUS", status: "loading" });
  expect(await decision).toBe("retry");
});

test("quitting while the failure is showing does not hang", async () => {
  const abort = new AbortController();
  const decision = presentSessionFailure({ stateManager: loadingSession() }, abort.signal, ERROR);
  abort.abort();
  expect(await decision).toBe("dismiss");
});
