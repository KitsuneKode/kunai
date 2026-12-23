// Shown before anything else, and only when there is nothing to play with
//
// It looks for the player again on its own, so installing it in another window
// is the whole job: this page closes itself. Escape browses without one.

import type { CapabilitySnapshot } from "@/ui";
import { Box, Text, useInput } from "ink";
import React, { useEffect, useRef, useState } from "react";

import { CompanionHost } from "../CompanionHost";
import { buildDependencyRows, type InstallTarget } from "../dependency-rows";
import { palette } from "../shell-theme";
import { PRESS } from "./stage-parts";
import { noteLines, StageNote, StageScreen } from "./stage-screen";

const LOOK_AGAIN_MS = 2_000;

/** The player this session needs and does not have. */
export function missingPlayer(snapshot: CapabilitySnapshot): "mpv" | "VLC" | null {
  if (snapshot.vlcRequired && !snapshot.vlc) return "VLC";
  if (snapshot.mpvRequired && !snapshot.mpv) return "mpv";
  return null;
}

export function PlayerMissing({
  snapshot,
  found,
  onCopy,
  onDone,
  target,
}: {
  readonly snapshot: CapabilitySnapshot;
  /** Cheap enough to ask every two seconds. */
  readonly found: () => Promise<boolean>;
  readonly onCopy: (command: string) => Promise<boolean>;
  readonly onDone: (result: "found" | "browse") => void;
  readonly target?: InstallTarget;
}) {
  const player = missingPlayer(snapshot) ?? "mpv";
  const command = buildDependencyRows(snapshot, target).find(
    (row) => row.id === player.toLowerCase(),
  )?.fix;
  const [note, setNote] = useState("");
  // Without a command for this system, the fix is the player's download page.
  const how = command?.startsWith("https://") ? " Get it here:" : " Run this in another terminal:";
  const why = `Kunai plays video in ${player}.${command ? how : ""}`;
  const status = note || `Continues by itself once ${player} is there.`;
  const looking = useRef(false);

  const look = async (asked: boolean) => {
    if (looking.current) return;
    looking.current = true;
    const here = await found().catch(() => false);
    looking.current = false;
    if (here) onDone("found");
    else if (asked) setNote(`Still no ${player}.`);
  };
  const lookRef = useRef(look);
  useEffect(() => {
    lookRef.current = look;
  });
  useEffect(() => {
    const timer = setInterval(() => void lookRef.current(false), LOOK_AGAIN_MS);
    timer.unref?.();
    return () => clearInterval(timer);
  }, []);

  useInput((input, key) => {
    if (key.ctrl || key.meta) return;
    if (key.escape) onDone("browse");
    else if (key.return) void look(true);
    else if (input === "c" && command) {
      void onCopy(command).then((copied) =>
        setNote(copied ? "Copied." : "No clipboard here. Select the line to copy it."),
      );
    }
  });

  return (
    <StageScreen
      title={`${player} is missing`}
      lines={(width) =>
        noteLines(why, width).length +
        noteLines(status, width).length +
        (command ? noteLines(command, width).length + 2 : 0)
      }
      keys={[
        { key: "Enter", label: "check now", press: PRESS.enter },
        ...(command ? [{ key: "c", label: "copy", press: "c" }] : []),
        { key: "Esc", label: "browse anyway", press: PRESS.escape },
      ]}
    >
      {({ width, roomy }) => (
        <>
          <StageNote text={why} width={width} />
          {command ? (
            <Box marginY={1} flexShrink={0}>
              <Text bold color={palette.accent}>
                {command}
              </Text>
            </Box>
          ) : null}
          <StageNote text={status} width={width} />
          {roomy ? <CompanionHost moment="setup" rows={5} marginTop={2} /> : null}
        </>
      )}
    </StageScreen>
  );
}
