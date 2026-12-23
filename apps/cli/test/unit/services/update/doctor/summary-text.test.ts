import { describe, expect, test } from "bun:test";

import { emptyMpvHardwareAccelProbe } from "@/infra/player/mpv-hwaccel-probe";
import type { LiveCheck } from "@/services/update/doctor/live-checks";
import { formatDoctorSummary } from "@/services/update/doctor/summary-text";
import type { DoctorFinding, DoctorReport } from "@/services/update/native-installer/doctor";

function report(findings: readonly DoctorFinding[] = []): DoctorReport {
  return {
    schemaVersion: 1,
    generatedAt: "2026-07-21T10:00:00.000Z",
    runningExecutable: { path: "/bin/kunai", version: "1.2.3" },
    pathCandidates: [],
    manifest: { status: "missing" },
    launcher: { path: "/bin/kunai", exists: true, kind: "file", target: null },
    versions: [],
    locks: [],
    transactions: [],
    platform: {},
    dependencies: {
      mpv: true,
      mpvRequired: true,
      vlc: false,
      vlcRequired: false,
      ffprobe: true,
      ytDlp: true,
      curl: { present: true, impersonates: true, profile: null },
      image: {
        terminal: "unknown",
        protocol: "none",
        renderer: "none",
        available: false,
        reason: "test",
      },
      mpvHardwareAccel: emptyMpvHardwareAccelProbe("not-probed"),
      issues: [],
    },
    playback: { playerKind: "managed-mpv", mpvHwdec: "mpv-default", mpvHwdecEmitted: null },
    storage: [],
    findings,
  };
}

const problem = (code: string, severity: DoctorFinding["severity"], message: string) => ({
  code,
  severity,
  message,
  remediation: ["do this"],
});

const films: LiveCheck = { area: "Film sources", state: "ok", detail: "Movy found a video" };
const deadFilms: LiveCheck = { ...films, state: "problem", detail: "No video", fix: "pick one" };
const deadAnime: LiveCheck = { ...deadFilms, area: "Anime sources" };

const verdictOf = (text: string) => text.split("\n")[0];

describe("kunai doctor's short answer", () => {
  test("opens with the verdict and has nothing to do when all is well", () => {
    const text = formatDoctorSummary(report(), [films]);
    expect(verdictOf(text)).toBe("Kunai is ready to play.");
    expect(text).toContain("Kunai 1.2.3");
    expect(text).not.toContain("What to do");
  });

  test("a missing player means nothing plays, and the fix is under it", () => {
    const text = formatDoctorSummary(
      report([
        problem("yt-dlp-missing", "warning", "yt-dlp not found. YouTube needs it."),
        problem("mpv-missing", "error", "mpv not found. Nothing will play."),
      ]),
      [films],
    );
    expect(verdictOf(text)).toBe("Kunai can't play anything yet.");
    expect(text.indexOf("mpv not found. Nothing")).toBeLessThan(text.indexOf("YouTube needs it."));
    expect(text).toContain("do this");
  });

  test("one dead lane still plays, two do not", () => {
    expect(verdictOf(formatDoctorSummary(report(), [films, deadAnime]))).toBe(
      "Kunai can play. One thing needs a look.",
    );
    expect(verdictOf(formatDoctorSummary(report(), [deadFilms, deadAnime]))).toBe(
      "Kunai can't play anything yet.",
    );
  });

  test("leaves out what is only for information", () => {
    const text = formatDoctorSummary(report([problem("path-winner", "info", "PATH resolves")]), []);
    expect(verdictOf(text)).toBe("Kunai is ready to play.");
    expect(text).not.toContain("PATH resolves");
  });
});
