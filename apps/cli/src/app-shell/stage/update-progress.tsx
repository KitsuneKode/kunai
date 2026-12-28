// An update being fetched, for whoever asked to see it
//
// Leaving does not stop it: the install belongs to the updater, and this page
// only watches. It closes itself when `work` is done. What went wrong is for
// whoever passed `work` to say.

import {
  describeInstallStep,
  watchInstall,
  type InstallStepView,
} from "@/services/update/install-progress";
import { Box, useInput } from "ink";
import React, { useEffect, useRef, useState } from "react";

import { CompanionHost } from "../CompanionHost";
import { plainModeEnabled } from "../plain-mode";
import { SakuraPetal } from "../primitives/SakuraPetal";
import { PRESS, StageBar } from "./stage-parts";
import { noteLines, StageNote, StageScreen } from "./stage-screen";

const LOOKING: InstallStepView = { share: null, words: "Looking for a new version" };
const LEAVE = "You can leave. It carries on, and starts the next time you open Kunai.";
/** Chunks land far faster than anyone reads, or than a screen reader can say. */
const REDRAW_MS = 100;
const PLAIN_REDRAW_MS = 10_000;
const BAR_MAX = 60;

export function UpdateProgress({
  work,
  onDone,
}: {
  readonly work: () => Promise<void>;
  readonly onDone: (how: "finished" | "left") => void;
}) {
  const [view, setView] = useState(LOOKING);
  const start = useRef({ work, onDone });
  useEffect(() => {
    let open = true;
    let waiting: ReturnType<typeof setTimeout> | null = null;
    let next = LOOKING;
    const redrawMs = plainModeEnabled() ? PLAIN_REDRAW_MS : REDRAW_MS;
    let phase = "";
    const stopWatching = watchInstall((step) => {
      next = describeInstallStep(step);
      if (phase !== step.kind) {
        phase = step.kind;
        if (waiting) clearTimeout(waiting);
        waiting = null;
        setView(next);
        return;
      }
      waiting ??= setTimeout(() => {
        waiting = null;
        setView(next);
      }, redrawMs);
    });
    const follow = async () => {
      const { work: run, onDone: done } = start.current;
      await run().catch(() => undefined);
      if (open) done("finished");
    };
    void follow();
    return () => {
      open = false;
      stopWatching();
      if (waiting) clearTimeout(waiting);
    };
  }, []);
  useInput((_input, key) => {
    if (key.escape) onDone("left");
  });
  const { share, words } = view;
  const moving = view !== LOOKING;

  return (
    <StageScreen
      title="Update"
      lines={(width) =>
        noteLines(words, Math.max(1, width - 2)).length +
        (share === null ? 0 : 2) +
        (moving ? noteLines(LEAVE, width).length : 0)
      }
      keys={[{ key: "Esc", label: moving ? "leave it running" : "back", press: PRESS.escape }]}
    >
      {({ width, roomy }) => (
        <>
          {share !== null ? (
            <Box marginBottom={1} flexShrink={0}>
              <StageBar share={share} width={Math.min(BAR_MAX, width)} />
            </Box>
          ) : null}
          <Box flexShrink={0} gap={1}>
            <SakuraPetal />
            <StageNote text={words} width={Math.max(1, width - 2)} />
          </Box>
          {moving ? <StageNote text={LEAVE} width={width} /> : null}
          {roomy ? <CompanionHost moment="setup" rows={5} marginTop={2} /> : null}
        </>
      )}
    </StageScreen>
  );
}
