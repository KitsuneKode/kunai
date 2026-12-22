// The full-screen pages that are not about a title, at the canonical widths.

import { CountInstall } from "@/app-shell/stage/count-install";
import { MachineCheck } from "@/app-shell/stage/machine-check";
import { PlayerMissing } from "@/app-shell/stage/player-missing";
import { emptyMpvHardwareAccelProbe } from "@/infra/player/mpv-hwaccel-probe";
import type { CapabilitySnapshot } from "@/ui";
import React from "react";

import { UNSET_PAYLOAD_FIXTURE } from "../support/analytics-fixtures";
import { captureSurface } from "./render-capture";

export const PAGE_ROWS = 24;

export const READY_MACHINE: CapabilitySnapshot = {
  mpv: true,
  mpvRequired: true,
  vlc: true,
  vlcRequired: false,
  ffprobe: true,
  ytDlp: true,
  curl: { present: true, impersonates: true, profile: "chrome150" },
  image: {
    terminal: "ghostty",
    protocol: "kitty",
    renderer: "kitty-native",
    available: true,
    reason: "capture fixture",
  },
  mpvHardwareAccel: emptyMpvHardwareAccelProbe("not-probed"),
  issues: [],
};

const issue = (id: "mpv-missing" | "yt-dlp-missing", command: string) => ({
  id,
  severity: "degraded" as const,
  message: id,
  remediation: [command],
  install: { arch: command },
});

export const WITHOUT_MPV: CapabilitySnapshot = {
  ...READY_MACHINE,
  mpv: false,
  mpvHardwareAccel: emptyMpvHardwareAccelProbe("mpv-not-found"),
  issues: [issue("mpv-missing", "sudo pacman -S mpv")],
};

export const WITHOUT_YTDLP: CapabilitySnapshot = {
  ...READY_MACHINE,
  ytDlp: false,
  issues: [issue("yt-dlp-missing", "sudo pacman -S yt-dlp")],
};

/** Pins the package manager, so a capture reads the same on every runner. */
export const ARCH = {
  platform: "linux",
  which: (command: string) => (command === "pacman" ? "/usr/bin/pacman" : null),
} as const;

const never = async () => false;

const count = <CountInstall payload={UNSET_PAYLOAD_FIXTURE} onAnswer={() => {}} />;
const missing = (
  <PlayerMissing
    snapshot={WITHOUT_MPV}
    found={never}
    onCopy={never}
    onDone={() => {}}
    target={ARCH}
  />
);
const machine = (
  <MachineCheck
    initial={WITHOUT_YTDLP}
    recheck={async () => READY_MACHINE}
    onCopy={never}
    onDone={() => {}}
    target={ARCH}
  />
);

export const pageFixtures = (): readonly (readonly [string, React.ReactElement])[] => [
  ["page-count-install", count],
  ["page-player-missing", missing],
  ["page-machine-check", machine],
];

if (import.meta.main) {
  for (const [name, node] of pageFixtures()) await captureSurface(name, node, PAGE_ROWS);
  process.exit(0);
}
