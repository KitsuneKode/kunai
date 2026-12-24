import { plainModeFromEnvironment } from "@/infra/shell/plain-environment";

import { describeInstallStep, watchInstall, type InstallStep } from "./install-progress";

const BAR_COLUMNS = 28;
const REDRAW_MS = 80;
const CLEAR_LINE = "\r\x1b[2K";

export type UpgradeOutput = {
  readonly isTTY?: boolean;
  readonly write: (text: string) => boolean;
};

/** The app's pink where the terminal can, its own bright magenta elsewhere. */
function accentOf(env: NodeJS.ProcessEnv): string {
  const exact = env.COLORTERM === "truecolor" || env.COLORTERM === "24bit";
  return exact ? "\x1b[38;2;255;143;177m" : "\x1b[95m";
}

function upgradeLine(step: InstallStep, env: NodeJS.ProcessEnv): string {
  const { share, words } = describeInstallStep(step);
  if (share === null) return words;
  const filled = Math.round(share * BAR_COLUMNS);
  const [on, off, reset] = env.NO_COLOR ? ["", "", ""] : [accentOf(env), "\x1b[90m", "\x1b[0m"];
  const bar = `${on}${"━".repeat(filled)}${off}${"─".repeat(BAR_COLUMNS - filled)}${reset}`;
  return `${bar}  ${`${Math.round(share * 100)}%`.padStart(4)}  ${words}`;
}

/**
 * Draws the install on one line of the terminal until the returned function is
 * called. Through a pipe or in plain mode it says each step once, in words.
 */
export function showInstallProgress(
  output: UpgradeOutput = process.stdout,
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = Date.now,
): () => void {
  const redraw = output.isTTY === true && plainModeFromEnvironment(env) !== true;
  let drawnAt = Number.NEGATIVE_INFINITY;
  let kind: InstallStep["kind"] | null = null;
  const stop = watchInstall((step) => {
    const changed = step.kind !== kind;
    kind = step.kind;
    if (!redraw) {
      if (changed) output.write(`${describeInstallStep(step).words.split(",")[0]}.\n`);
      return;
    }
    if (!changed && now() - drawnAt < REDRAW_MS) return;
    drawnAt = now();
    output.write(CLEAR_LINE + upgradeLine(step, env));
  });
  return () => {
    stop();
    if (redraw && kind !== null) output.write(CLEAR_LINE);
  };
}
