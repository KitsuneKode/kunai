import type { Container } from "@/container";
import { Box, Text, useInput } from "ink";
import React, { useCallback, useEffect, useRef, useState } from "react";

import { mountRootContent } from "./root-content-state";
import { palette } from "./shell-theme";
import { PRESS } from "./stage/stage-parts";
import { noteLines, StageScreen } from "./stage/stage-screen";
import { connectNamedTracker, type TrackerConnectOutcome } from "./workflows/tracker-connect";

export type { TrackerConnectOutcome } from "./workflows/tracker-connect";

type TrackerConnect = (
  signal: AbortSignal,
  onPrompt: (message: string) => void,
) => Promise<TrackerConnectOutcome>;

type ConnectPhase =
  | { readonly kind: "connecting"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export function TrackerConnectShell({
  trackerName,
  connect,
  finish,
}: {
  readonly trackerName: string;
  readonly connect: TrackerConnect;
  readonly finish: (outcome: TrackerConnectOutcome) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<ConnectPhase>({
    kind: "connecting",
    message: "Opening your browser",
  });
  const controllerRef = useRef<AbortController | null>(null);
  const finishedRef = useRef(false);

  const finishOnce = useCallback(
    (outcome: TrackerConnectOutcome) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      finish(outcome);
    },
    [finish],
  );

  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    let active = true;

    setPhase({ kind: "connecting", message: "Opening your browser" });

    const run = async () => {
      try {
        const outcome = await connect(controller.signal, (message) => {
          if (active && !controller.signal.aborted) {
            setPhase({ kind: "connecting", message });
          }
        });
        if (!active) return;
        if (outcome.status === "failed") {
          setPhase({ kind: "failed", message: outcome.error });
          return;
        }
        finishOnce(outcome);
      } catch (error) {
        // A tracker adapter that *throws* rather than returning a failed
        // outcome must not escape as an unhandled rejection: `main.ts` treats
        // one as fatal and shuts the whole session down. Linking an account is
        // optional, so a thrown error becomes the same retryable failure a
        // returned one does.
        if (!active) return;
        setPhase({
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    };
    void run();

    return () => {
      active = false;
      controller.abort();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- bumping attempt is how the user retries a failed connect
  }, [attempt, connect, finishOnce]);

  useInput((input, key) => {
    const plainKey = !key.ctrl && !key.meta;
    if (key.escape || (plainKey && input.toLowerCase() === "q")) {
      controllerRef.current?.abort();
      finishOnce({ status: "cancelled" });
      return;
    }
    if (phase.kind === "failed" && plainKey && input.toLowerCase() === "r") {
      setAttempt((current) => current + 1);
    }
  });

  const failed = phase.kind === "failed";
  const next = failed
    ? "Nothing changed. You can try again now or later."
    : "Say yes in the browser and come back here.";
  return (
    <StageScreen
      title={failed ? `${trackerName} did not connect` : `Connect ${trackerName}`}
      lines={(width) => noteLines(phase.message, Math.min(width, 72)).length + 3}
      keys={[
        ...(failed ? [{ key: "R", label: "try again", press: "r" }] : []),
        { key: "Esc", label: failed ? "back" : "stop", press: PRESS.escape },
      ]}
    >
      {({ width }) => (
        <>
          {noteLines(phase.message, Math.min(width, 72)).map((line) => (
            <Text key={line} color={failed ? palette.dangerText : palette.text}>
              {line}
            </Text>
          ))}
          <Box marginTop={1}>
            <Text color={palette.textDim}>{next}</Text>
          </Box>
        </>
      )}
    </StageScreen>
  );
}

export async function openTrackerConnectShell(
  container: Container,
  tracker: "anilist" | "tmdb",
): Promise<TrackerConnectOutcome> {
  const adapter = container.syncService.adapters.find((candidate) => candidate.id === tracker);
  if (!adapter || adapter.getConnection().state === "connected") {
    return connectNamedTracker(container, tracker, {
      signal: new AbortController().signal,
    });
  }

  const trackerName = adapter.displayName ?? (tracker === "anilist" ? "AniList" : "TMDB");
  const connect: TrackerConnect = (signal, onPrompt) =>
    connectNamedTracker(container, tracker, { signal, onPrompt });
  const fallbackValue: TrackerConnectOutcome = { status: "cancelled" };
  const session = mountRootContent<TrackerConnectOutcome>({
    kind: "picker",
    renderContent: (finish) => (
      <TrackerConnectShell trackerName={trackerName} connect={connect} finish={finish} />
    ),
    fallbackValue,
  });
  return session.result;
}
