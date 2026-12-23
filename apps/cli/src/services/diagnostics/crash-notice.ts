// What a crash leaves in the terminal
//
// The screen Kunai drew is gone by then, so this is the only thing that can say what
// happened, what was kept and how to report it. Nothing is sent: the details are a
// file on this computer, and the link opens a form the person fills in.

import { mkdirSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";

import { redactBundleText } from "./bundle-redaction";
import { resolveRedactionHomeDir } from "./redaction";

const NEW_ISSUE = "https://github.com/KitsuneKode/kunai/issues/new";
/** Long enough to recognize, short enough that the link survives a narrow terminal. */
const SUMMARY_LENGTH = 160;

export type CrashContext = {
  readonly version: string;
  /** Kunai got far enough to keep a place and lists. */
  readonly started: boolean;
  readonly directory: string;
};

function withoutPrivateDetails(text: string): string {
  let username: string | undefined;
  try {
    ({ username } = userInfo());
  } catch {
    // A user id without an account, as in some containers.
  }
  return redactBundleText(text, { homeDir: resolveRedactionHomeDir(), username });
}

function saveReport(directory: string, text: string): string | null {
  // One file, written over: a crash that repeats does not fill the disk.
  const path = join(directory, "crash.txt");
  try {
    mkdirSync(directory, { recursive: true });
    writeFileSync(path, text, { mode: 0o600 });
    return path;
  } catch {
    return null;
  }
}

/** Runs while the process is closing, so everything here is synchronous. */
export function crashNotice(cause: Error | string, context: CrashContext): string {
  const thrown = cause instanceof Error;
  const message = thrown ? cause.message || cause.name : cause;
  const [firstLine = ""] = withoutPrivateDetails(message).trim().split("\n");
  const summary =
    firstLine.length > SUMMARY_LENGTH ? `${firstLine.slice(0, SUMMARY_LENGTH - 1)}…` : firstLine;
  const system = `${process.platform} ${process.arch}`;
  const terminal = process.env.TERM_PROGRAM ?? process.env.TERM ?? "unknown";
  const stack = (thrown ? cause.stack : undefined) ?? message;

  const path = saveReport(
    context.directory,
    `${[
      `Kunai ${context.version}`,
      `System: ${system}`,
      `Terminal: ${terminal}`,
      `Bun: ${Bun.version}`,
      "",
      withoutPrivateDetails(stack),
    ].join("\n")}\n`,
  );
  const form = new URLSearchParams({
    template: "bug_report.yml",
    title: `Kunai closed: ${summary}`.slice(0, 90),
    version: context.version,
    os: system,
    terminal,
  });

  return [
    `Kunai closed because of an error: ${summary || "unknown"}`,
    context.started
      ? "Your place and lists are saved. Run kunai to carry on."
      : "Run kunai doctor to check your setup.",
    "",
    "To report it, open this link:",
    `  ${NEW_ISSUE}?${form.toString()}`,
    // Without the file the stack is the only evidence, so it goes on screen.
    ...(path ? ["and attach this file:", `  ${path}`] : ["", withoutPrivateDetails(stack)]),
  ].join("\n");
}
