// What this computer has, and the one command for what it lacks
//
// `/setup` and `kunai --setup`. Everything else setup used to ask is a setting.

import type { CapabilitySnapshot } from "@/ui";
import { Box, Text, useInput } from "ink";
import React, { useState } from "react";

import { CompanionHost } from "../CompanionHost";
import {
  buildDependencyRows,
  type InstallTarget,
  type ScopedDependencyRow,
} from "../dependency-rows";
import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { PRESS } from "./stage-parts";
import { noteLines, StageNote, StageScreen } from "./stage-screen";

/** The rows a person can read and act on; an unused player is neither. */
export function machineRows(
  snapshot: CapabilitySnapshot,
  target?: InstallTarget,
): readonly ScopedDependencyRow[] {
  return buildDependencyRows(snapshot, target).filter((row) => {
    if (row.id === "mpv") return snapshot.mpvRequired;
    if (row.id === "vlc") return snapshot.vlcRequired;
    return row.id !== "mpv-hwaccel" || row.state !== "ok";
  });
}

export function machineTitle(rows: readonly ScopedDependencyRow[]): string {
  const missing = rows.filter((row) => row.state !== "ok" && row.fix);
  if (missing.length === 0) return "Ready to play";
  return missing.length === 1
    ? `${missing[0]?.name} is missing`
    : `${missing.length} things missing`;
}

export function MachineCheck({
  initial,
  recheck,
  onCopy,
  onDone,
  target,
}: {
  readonly initial: CapabilitySnapshot;
  readonly recheck: () => Promise<CapabilitySnapshot>;
  readonly onCopy: (command: string) => Promise<boolean>;
  readonly onDone: (next: "close" | "settings") => void;
  readonly target?: InstallTarget;
}) {
  const [snapshot, setSnapshot] = useState(initial);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState("");
  const rows = machineRows(snapshot, target);
  const [selected, setSelected] = useState(() =>
    Math.max(
      0,
      rows.findIndex((row) => row.state !== "ok" && row.fix),
    ),
  );
  const at = Math.min(selected, rows.length - 1);
  const row = rows[at];
  const plain = plainModeEnabled();

  const check = async () => {
    if (checking) return;
    setChecking(true);
    setNote("");
    const next = await recheck().catch(() => null);
    setChecking(false);
    if (next) setSnapshot(next);
    else setNote("Could not check. Try again.");
  };
  const move = (index: number) => {
    setNote("");
    setSelected(Math.max(0, Math.min(rows.length - 1, index)));
  };

  useInput((input, key) => {
    if (key.ctrl || key.meta) return;
    if (key.escape) onDone("close");
    else if (key.return) void check();
    else if (key.upArrow) move(at - 1);
    else if (key.downArrow) move(at + 1);
    else if (input === "s") onDone("settings");
    else if (input === "c" && row?.fix) {
      void onCopy(row.fix).then((copied) =>
        setNote(copied ? "Copied." : "No clipboard here. Select the line to copy it."),
      );
    }
  });

  const about = row && row.state !== "ok" ? (row.consequence ?? row.detail) : "";
  const nameWidth = Math.max(...rows.map((item) => item.name.length)) + 3;
  return (
    <StageScreen
      title={machineTitle(rows)}
      lines={(width) =>
        rows.length +
        2 +
        (about ? noteLines(about, width).length : 0) +
        (row?.fix ? noteLines(row.fix, width).length : 0)
      }
      keys={[
        { key: "Enter", label: checking ? "checking" : "check again", press: PRESS.enter },
        ...(row?.fix ? [{ key: "c", label: "copy", press: "c" }] : []),
        { key: "s", label: "settings", press: "s" },
        { key: "Esc", label: "done", press: PRESS.escape },
      ]}
    >
      {({ width, roomy }) => (
        <>
          <Box flexDirection="column" flexShrink={0}>
            {rows.map((item, index) => {
              const ok = item.state === "ok";
              const on = index === at;
              const mark = plain ? (ok ? "ok      " : "missing ") : ok ? "✓ " : "✗ ";
              return (
                <MouseTarget
                  key={item.id}
                  id={`machine:${item.id}`}
                  lift
                  active
                  onClick={() => move(index)}
                >
                  <Box
                    width={width}
                    backgroundColor={on && !plain ? palette.surfaceActive : undefined}
                  >
                    <Text color={palette.accent}>{on ? (plain ? "> " : "▌ ") : "  "}</Text>
                    <Text color={ok ? palette.ok : palette.warn}>{mark}</Text>
                    <Text bold={on} color={palette.text}>
                      {item.name.padEnd(nameWidth)}
                    </Text>
                    <Text color={palette.muted}>
                      {truncateLine(item.role, Math.max(1, width - nameWidth - 12))}
                    </Text>
                  </Box>
                </MouseTarget>
              );
            })}
          </Box>
          {row ? (
            <Box flexDirection="column" flexShrink={0} marginTop={1}>
              {about ? <StageNote text={about} width={width} /> : null}
              {row.fix ? (
                <Text bold color={palette.accent}>
                  {row.fix}
                </Text>
              ) : null}
              {note ? <Text color={palette.muted}>{note}</Text> : null}
            </Box>
          ) : null}
          {roomy && rows.every((item) => item.state === "ok") ? (
            <CompanionHost moment="settled" rows={5} marginTop={1} />
          ) : null}
        </>
      )}
    </StageScreen>
  );
}
