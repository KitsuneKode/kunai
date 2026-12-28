import { plainModeFromEnvironment } from "@/infra/shell/plain-environment";

import { describeInstallStep, watchInstall, type InstallStep } from "./install-progress";

const BAR_COLUMNS = 28;
const REDRAW_MS = 80;
const CLEAR_LINE = "\r\x1b[2K";

export type UpgradeOutput = {
  readonly isTTY?: boolean;
  readonly columns?: number;
  readonly write: (text: string) => boolean;
};

/** The app's pink where the terminal can, its own bright magenta elsewhere. */
function accentOf(env: NodeJS.ProcessEnv): string {
  const exact = env.COLORTERM === "truecolor" || env.COLORTERM === "24bit";
  return exact ? "\x1b[38;2;255;143;177m" : "\x1b[95m";
}

function upgradeLine(
  step: InstallStep | null,
  env: NodeJS.ProcessEnv,
  initial: string,
  columns: number,
  frame: number,
): string {
  const { share, words } = step ? describeInstallStep(step) : { share: null, words: initial };
  const mark = ["❀", "✿", "❁", "✾"][frame % 4];
  const width = Math.max(1, columns - 1);
  const barWidth = Math.min(BAR_COLUMNS, width - words.length - 11);
  if (share === null || barWidth < 6) return (mark + " " + words).slice(0, width);
  const filled = Math.round(share * barWidth);
  const [on, off, reset] = env.NO_COLOR ? ["", "", ""] : [accentOf(env), "\x1b[90m", "\x1b[0m"];
  const bar = `${on}${"━".repeat(filled)}${off}${"─".repeat(barWidth - filled)}${reset}`;
  return `${mark} ${bar}  ${`${Math.round(share * 100)}%`.padStart(4)}  ${words}`;
}

/**
 * Draws the install on one line of the terminal until the returned function is
 * called. Through a pipe or in plain mode it says each step once, in words.
 */
export function showInstallProgress(
  output: UpgradeOutput = process.stdout,
  env: NodeJS.ProcessEnv = process.env,
  now: () => number = Date.now,
  initial = "Preparing download",
): () => void {
  const redraw = output.isTTY === true && plainModeFromEnvironment(env) !== true;
  const animate =
    redraw &&
    ![env.KUNAI_REDUCED_MOTION, env.NO_MOTION].some(
      (flag) => flag && !/^(0|false|no|off)$/i.test(flag.trim()),
    );
  let latest: InstallStep | null = null;
  let frame = 0;
  let drawnAt = Number.NEGATIVE_INFINITY;
  const draw = () => {
    drawnAt = now();
    output.write(CLEAR_LINE + upgradeLine(latest, env, initial, output.columns || 80, frame));
  };
  let kind: InstallStep["kind"] | null = null;
  const stop = watchInstall((step) => {
    const changed = step.kind !== kind;
    kind = step.kind;
    if (!redraw) {
      if (changed) output.write(`${describeInstallStep(step).words.split(",")[0]}.\n`);
      return;
    }
    latest = step;
    if (!changed && now() - drawnAt < REDRAW_MS) return;
    draw();
  });
  if (redraw && !latest) draw();
  const timer = animate
    ? setInterval(() => {
        frame++;
        draw();
      }, 150)
    : null;
  timer?.unref();
  return () => {
    if (timer) clearInterval(timer);
    stop();
    if (redraw) output.write(CLEAR_LINE);
  };
}
