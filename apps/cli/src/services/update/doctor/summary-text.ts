import { resolveInstallCommand } from "@/infra/os/install-commands";

import type { DoctorFinding, DoctorReport } from "../native-installer/doctor";
import type { LiveCheck } from "./live-checks";

export type RowState = "ok" | "look" | "broken" | "skipped";

type Row = {
  readonly area: string;
  readonly state: RowState;
  readonly detail: string;
};

type Fix = { readonly problem: string; readonly steps: readonly string[] };

const MARK = {
  ok: "ok",
  look: "look",
  broken: "fix",
  skipped: "skip",
} as const satisfies { readonly [State in RowState]: string };

const LIVE_STATE = {
  ok: "ok",
  problem: "broken",
  skipped: "skipped",
} as const satisfies { readonly [State in LiveCheck["state"]]: RowState };

const PLAYER_CODES = new Set(["mpv-missing", "vlc-missing", "android-player-handoff-missing"]);
const HELPER_CODES = new Set([
  "yt-dlp-missing",
  "ffmpeg-missing",
  "curl-missing",
  "curl-invocation-failed",
  "curl-impersonate-missing",
]);

function areaOf(finding: DoctorFinding): "Player" | "Helpers" | "Folders" | "Install" {
  if (PLAYER_CODES.has(finding.code)) return "Player";
  if (HELPER_CODES.has(finding.code)) return "Helpers";
  return finding.code.startsWith("storage-not-writable") ? "Folders" : "Install";
}

function fineDetail(area: "Player" | "Helpers" | "Folders" | "Install", report: DoctorReport) {
  if (area === "Player") {
    const kind = report.playback?.playerKind;
    if (kind === "managed-mpv") return "mpv";
    return kind === "managed-vlc" ? "VLC" : "VLC or mpv for Android";
  }
  if (area === "Helpers") return "yt-dlp, ffmpeg and curl are all here";
  if (area === "Folders") return "Settings, history and pictures can be saved";
  const { manifest } = report;
  const how = manifest.status === "loaded" ? `, installed with ${manifest.manifest.method}` : "";
  return `Kunai ${report.runningExecutable.version}${how}`;
}

function installRow(area: "Player" | "Helpers" | "Folders" | "Install", report: DoctorReport): Row {
  const problems = report.findings.filter(
    (finding) => finding.severity !== "info" && areaOf(finding) === area,
  );
  const worst = problems.find(({ severity }) => severity === "error") ?? problems[0];
  if (!worst) return { area, state: "ok", detail: fineDetail(area, report) };
  const more = problems.length > 1 ? `, and ${problems.length - 1} more` : "";
  // The full sentence is under "To fix"; the row only has to say where.
  const [headline = worst.message] = worst.message.split(/\. |\.$/);
  return { area, state: worst.severity === "error" ? "broken" : "look", detail: headline + more };
}

function installFix(finding: DoctorFinding, report: DoctorReport): Fix {
  // The report lists every system's command. A person only needs their own.
  const issue = report.dependencies.issues.find(({ id }) => id === finding.code);
  const command = issue?.install ? resolveInstallCommand(issue.install) : null;
  return { problem: finding.message, steps: command ? [command] : finding.remediation };
}

/** Without one of these nothing plays, whatever else is fine. */
const NEEDED = new Set(["Player", "Folders"]);

function verdict(rows: readonly Row[]): string {
  const wrong = rows.filter(({ state }) => state === "look" || state === "broken");
  if (wrong.length === 0) return "Kunai is ready to play.";
  const deadLanes = wrong.filter(({ area }) => area.endsWith("sources")).length;
  if (deadLanes === 2 || wrong.some(({ area }) => NEEDED.has(area))) {
    return "Kunai can't play anything yet.";
  }
  return `Kunai can play. ${wrong.length === 1 ? "One thing needs" : `${wrong.length} things need`} a look.`;
}

/** What `kunai doctor` prints: can it play, what was checked, what to do about it. */
export function formatDoctorSummary(
  report: DoctorReport,
  live: readonly LiveCheck[],
  paint: (state: RowState, text: string) => string = (_state, text) => text,
): string {
  const rows: readonly Row[] = [
    ...(["Player", "Helpers", "Folders", "Install"] as const).map((area) =>
      installRow(area, report),
    ),
    ...live.map(({ area, state, detail }) => ({ area, state: LIVE_STATE[state], detail })),
  ];
  const fixes: readonly Fix[] = [
    ...report.findings
      .filter(({ severity }) => severity !== "info")
      .sort((left, right) => Number(right.severity === "error") - Number(left.severity === "error"))
      .map((finding) => installFix(finding, report)),
    ...live.flatMap(({ detail, fix }) => (fix ? [{ problem: `${detail}.`, steps: [fix] }] : [])),
  ];

  const lines = [verdict(rows), ""];
  for (const { area, state, detail } of rows) {
    lines.push(`  ${paint(state, MARK[state].padEnd(6))}${area.padEnd(15)}${detail}`);
  }
  if (fixes.length > 0) lines.push("", "What to do");
  for (const { problem, steps } of fixes) {
    lines.push(`  ${problem}`, ...steps.map((step) => (step ? `    ${step}` : "")));
  }
  lines.push("", "kunai doctor --all lists every path, version and lock.");
  return `${lines.join("\n")}\n`;
}
