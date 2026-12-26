import type { fetchRemoteSubtitle } from "@/services/playback/remote-subtitle-download";
import type { checkStremioPlaybackPreflight } from "@/services/playback/stream-health-check";
import { isJsonString } from "@kunai/types";

import { whichLive } from "../os/which";
import {
  openMpvIpcSession,
  waitForMpvIpcEndpoint,
  type MpvIpcSession,
  type MpvIpcSessionOptions,
} from "./mpv-ipc";
import type { createPlaybackOutputGate } from "./playback-output-gate";
import type { createPlaybackWatchdog } from "./playback-watchdog";
import type { StreamGateway } from "./stream-gateway";

export type PersistentMpvSessionRuntime = {
  /** Injectable event source for deterministic playback lifecycle tests. */
  createPlaybackWatchdog?: typeof createPlaybackWatchdog;
  /** Injectable strict addon preflight; production uses checkStremioPlaybackPreflight. */
  checkAddonPreflight?: typeof checkStremioPlaybackPreflight;
  /** Injectable gateway factory for addon relay tests; production uses createStreamGateway. */
  openAddonGateway?: () => StreamGateway;
  /** Guarded subtitle download seam; production uses fetchRemoteSubtitle. */
  downloadSubtitle?: typeof fetchRemoteSubtitle;
  /** One output gate per playback cycle; tests inject a short decode grace. */
  createPlaybackOutputGate?: typeof createPlaybackOutputGate;
  which(command: string): string | null;
  /** Optional filesystem probe for mpv discovery (flatpak app dirs). Defaults to real fs. */
  exists?(path: string): boolean;
  /** Deterministic clock for cooldown-sensitive recovery logic in tests. */
  now?(): number;
  /** Deterministic waits for the reload deadline and the control-link retry in tests. */
  sleep?(ms: number): Promise<void>;
  spawn(
    command: string[],
    options: Parameters<typeof Bun.spawn>[1],
  ): Pick<Bun.Subprocess, "exited" | "killed" | "exitCode" | "kill">;
  waitForIpcEndpoint: typeof waitForMpvIpcEndpoint;
  openIpcSession(options: MpvIpcSessionOptions): Promise<MpvIpcSession>;
};

export type MpvProcess = Pick<Bun.Subprocess, "exited" | "killed" | "exitCode" | "kill"> & {
  readonly signalCode?: Bun.Subprocess["signalCode"];
};

export function readMpvExitSignal(proc: MpvProcess | null): NodeJS.Signals | null {
  if (proc?.signalCode === undefined) return proc?.killed ? "SIGTERM" : null;
  return isJsonString(proc.signalCode) ? proc.signalCode : null;
}

export function isMpvRunning(proc: MpvProcess | null): boolean {
  return proc !== null && proc.exitCode === null && readMpvExitSignal(proc) === null;
}

/** A wait that never keeps Kunai running after the user has quit. */
export function unrefSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref();
  });
}

export const defaultPersistentMpvSessionRuntime: PersistentMpvSessionRuntime = {
  which: (command) => whichLive(command),
  spawn: (command, options) => Bun.spawn(command, options),
  waitForIpcEndpoint: waitForMpvIpcEndpoint,
  openIpcSession: openMpvIpcSession,
};
