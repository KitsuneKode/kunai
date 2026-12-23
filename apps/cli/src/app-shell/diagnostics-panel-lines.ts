import { isPlaybackTransportStarted } from "@/domain/session/SessionState";
import type { DiagnosticEvent } from "@/services/diagnostics/diagnostic-event";
import {
  formatHealthRowDetail,
  type DiagnosticsHealthRow,
  type DiagnosticsInsight,
  type DiagnosticsSubsystem,
} from "@/services/diagnostics/diagnostics-insight";

import { buildDiagnosticsSections } from "./diagnostics-dashboard-model";
import {
  buildDiagnosticsPanelModel,
  flattenDiagnosticsPanelSpans,
  resolveDiagnosticsExpandedSpanIds,
} from "./diagnostics-panel.model";
import { VISUAL_SECTION_RULE } from "./plain-mode";
import type { ShellPanelLine } from "./types";

function sectionHeader(title: string): ShellPanelLine {
  return { label: `${VISUAL_SECTION_RULE}${title}`, detail: "", tone: "info" };
}

const HEALTH_SUBSYSTEM_LABELS: Record<DiagnosticsSubsystem, string> = {
  playback: "Playback",
  provider: "Source",
  network: "Network",
  cache: "Cache",
  subtitles: "Subtitles",
  downloads: "Downloads",
  discord: "Discord",
  "release-sync": "New episodes",
  memory: "Memory",
};

/**
 * Whether the Verdict row adds anything beyond the health rows below it.
 *
 * When exactly one subsystem is unhealthy, the verdict is that subsystem's
 * message restated — and the overlay header renders it a third time, so a
 * single Discord failure filled three lines of a panel that only had room for
 * eighteen.
 */
export function shouldRenderVerdictRow(
  verdictDetail: string,
  healthDetails: readonly string[],
): boolean {
  if (!verdictDetail) return false;
  // An empty row detail is contained in every string, so it would hide every
  // verdict rather than deduplicate one.
  const covering = healthDetails.filter((detail) => detail && verdictDetail.includes(detail));
  return covering.length !== 1;
}

export function buildDiagnosticsPanelLinesFromInsight({
  insight,
  developerMode = false,
  expandedSpanIds,
}: {
  insight: DiagnosticsInsight;
  developerMode?: boolean;
  /** When null/undefined, newest span is expanded by default. */
  expandedSpanIds?: ReadonlySet<string> | null;
}): readonly ShellPanelLine[] {
  const verdictTone = severityToTone(insight.sessionVerdict.severity);

  // Same de-duplication as the health rows: the verdict frequently restates its
  // own cause ("unavailable, unavailable"), which buries the one line the user
  // opened this panel to read.
  const verdictDetail = formatHealthRowDetail({
    label: "",
    reason: insight.likelyCause,
    recommendedActionLabel: insight.sessionVerdict.primaryActionLabel,
  } as DiagnosticsHealthRow);
  // Grouped by actionability rather than by subsystem, so the thing the user
  // must act on leads and "not measured yet" cannot be mistaken for a fault.
  const healthSections = buildDiagnosticsSections(insight.healthRows);
  const healthLines = healthSections.flatMap((section) =>
    section.rows.map((row) => healthRowToPanelLine(row)),
  );
  const verdictRow: readonly ShellPanelLine[] = shouldRenderVerdictRow(
    verdictDetail,
    healthLines.map((line) => line.detail ?? ""),
  )
    ? [{ label: "In short", detail: sentence(verdictDetail), tone: verdictTone }]
    : [];

  const playbackStatus = insight.currentPlaybackEvidence.playbackStatus;
  const startupFailure =
    playbackStatus !== "idle" &&
    (insight.sessionVerdict.severity === "blocked" ||
      insight.sessionVerdict.severity === "recoverable") &&
    !isPlaybackTransportStarted(playbackStatus);
  const startupFailureLead: readonly ShellPanelLine[] = startupFailure
    ? [
        {
          label: "Why it didn't start",
          detail: sentence(insight.likelyCause),
          tone: verdictTone,
        },
      ]
    : [];
  const verdictLines: readonly ShellPanelLine[] =
    startupFailureLead.length > 0
      ? verdictRow
      : verdictRow.length > 0
        ? [sectionHeader("Right now"), ...verdictRow]
        : [];

  return [
    ...startupFailureLead,
    ...verdictLines,
    ...healthSections.flatMap((section) => [
      sectionHeader(section.title),
      ...section.rows.map((row) => healthRowToPanelLine(row)),
    ]),
    sectionHeader("What is playing"),
    ...buildCurrentPlaybackLines(insight),
    ...buildDecisionTimelineLines(insight, developerMode),
    sectionHeader("For developers"),
    ...buildDeveloperEvidenceLines(insight, developerMode, expandedSpanIds),
    sectionHeader("Send a report"),
    {
      label: "/export-diagnostics",
      detail: "Save a report as a file, with private details removed",
    },
    { label: "e", detail: "The same, from this page" },
    { label: "/report-issue", detail: "Open a GitHub issue with the details filled in" },
    {
      label: "kunai diagnostics recent",
      detail: "Print recent events for a script or an AI agent",
    },
  ];
}

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function healthRowToPanelLine(row: DiagnosticsHealthRow): ShellPanelLine {
  return {
    label: HEALTH_SUBSYSTEM_LABELS[row.subsystem],
    // The heading above already says whether this is a fault.
    detail: sentence(formatHealthRowDetail({ ...row, label: "" })),
    tone: severityToTone(row.severity),
  };
}

function buildCurrentPlaybackLines(insight: DiagnosticsInsight): ShellPanelLine[] {
  const evidence = insight.currentPlaybackEvidence;
  if (evidence.playbackStatus === "idle") {
    return [{ label: "Now", detail: "Nothing is playing", tone: "neutral" }];
  }
  return [
    { label: "Title", detail: evidence.title, tone: "neutral" },
    { label: "Episode", detail: evidence.episode, tone: "neutral" },
    { label: "Source", detail: evidence.provider, tone: "neutral" },
    { label: "State", detail: evidence.playbackStatus, tone: "neutral" },
    { label: "Subtitles", detail: evidence.subtitleOutcome, tone: "neutral" },
  ];
}

function buildDeveloperEvidenceLines(
  insight: DiagnosticsInsight,
  developerMode: boolean,
  expandedSpanIds?: ReadonlySet<string> | null,
): ShellPanelLine[] {
  const dev = insight.developerEvidence;
  const correlationParts = [
    dev.correlation.sessionId ? `session ${compactId(dev.correlation.sessionId)}` : null,
    dev.correlation.playbackCycleId ? `cycle ${compactId(dev.correlation.playbackCycleId)}` : null,
    dev.correlation.providerAttemptId
      ? `provider ${compactId(dev.correlation.providerAttemptId)}`
      : null,
    dev.correlation.traceId ? `trace ${compactId(dev.correlation.traceId)}` : null,
    dev.correlation.spanId ? `span ${compactId(dev.correlation.spanId)}` : null,
  ].filter(Boolean);

  const evidence = insight.currentPlaybackEvidence;
  const lines: ShellPanelLine[] = [
    { label: "Attempt", detail: evidence.playbackGeneration, tone: "neutral" },
    { label: "Server", detail: evidence.sourceState, tone: "neutral" },
    { label: "Stream cache", detail: evidence.cacheState, tone: "neutral" },
    { label: "Recovery", detail: evidence.recoverStatus, tone: "neutral" },
    { label: "Slowest step", detail: evidence.slowestStartupStage, tone: "neutral" },
    {
      label: "Correlation",
      detail: correlationParts.length > 0 ? correlationParts.join(", ") : "None yet",
      tone: "neutral",
    },
    {
      label: "Provider timeline",
      detail: dev.providerTimeline,
      tone: "neutral",
    },
    {
      label: "Provider attempts",
      detail: dev.providerAttempts,
      tone: "neutral",
    },
  ];

  if (dev.sourceAttempts) {
    lines.push({
      label: "Source attempts",
      detail: dev.sourceAttempts,
      tone: dev.sourceAttempts.includes("failed") ? "warning" : "info",
    });
  }

  lines.push({
    label: "Playback startup",
    detail: dev.playbackStartup,
    tone: "neutral",
  });

  if (dev.sourceInventoryWarnings.length > 0) {
    lines.push({
      label: "Source inventory warnings",
      detail: dev.sourceInventoryWarnings.join(", "),
      tone: "warning",
    });
  }

  if (dev.networkEvents.length > 0) {
    lines.push({
      label: "mpv/network",
      detail: dev.networkEvents.join(", "),
      tone: "neutral",
    });
  }

  lines.push(...buildRecentSpanLines(dev.recentEvents, developerMode, expandedSpanIds));

  return lines;
}

function buildRecentSpanLines(
  recentEvents: readonly DiagnosticEvent[],
  developerMode: boolean,
  expandedSpanIds?: ReadonlySet<string> | null,
): readonly ShellPanelLine[] {
  const eventLimit = developerMode ? 40 : 16;
  const boundedEvents = recentEvents.slice(0, eventLimit);
  const model = buildDiagnosticsPanelModel({ recentEvents: boundedEvents });

  if (model.spans.length === 0) {
    return [
      {
        label: "Recent events",
        detail: "Newest first",
        tone: "info",
      },
      ...formatDiagnosticTimelineLines(boundedEvents, developerMode ? 20 : 8),
    ];
  }

  const expanded = resolveDiagnosticsExpandedSpanIds(model, expandedSpanIds);
  return [
    {
      label: "Recent spans",
      detail: "Newest first. Space opens and closes one",
      tone: "info",
    },
    ...flattenDiagnosticsPanelSpans(model, expanded),
  ];
}

/**
 * Decision-family operations: rows that explain WHY the runtime chose a path
 * (continue local vs stream, provider pick, recovery, fallback), separated
 * from raw event noise so users can audit behavior without developer mode.
 */
function isDecisionEvent(event: DiagnosticEvent): boolean {
  const operation = event.operation ?? "";
  return (
    operation.startsWith("continuation.") ||
    operation.includes("decision") ||
    operation === "provider.resolve.fallback"
  );
}

function buildDecisionTimelineLines(
  insight: DiagnosticsInsight,
  developerMode: boolean,
): ShellPanelLine[] {
  const decisions = insight.developerEvidence.recentEvents.filter(isDecisionEvent);
  if (decisions.length === 0) return [];
  return [
    sectionHeader("What Kunai chose, and why"),
    ...decisions.slice(0, developerMode ? 12 : 6).map((event) => ({
      label: `${event.category}.${event.operation}`,
      detail: [event.message, formatTimelineCorrelation(event)].filter(Boolean).join(", "),
      tone: (event.level === "error"
        ? "error"
        : event.level === "warn"
          ? "warning"
          : "neutral") as ShellPanelLine["tone"],
    })),
  ];
}

function formatDiagnosticTimelineLines(
  recentEvents: readonly DiagnosticEvent[],
  limit: number,
): readonly ShellPanelLine[] {
  if (recentEvents.length === 0) {
    return [{ label: "No events", detail: "No diagnostic events recorded yet", tone: "neutral" }];
  }

  return recentEvents.slice(0, limit).map((event) => ({
    label: `${new Date(event.timestamp).toISOString()} [${event.level}]`,
    detail: [
      `${event.category}.${event.operation}`,
      event.message,
      formatTimelineCorrelation(event),
    ]
      .filter(Boolean)
      .join(", "),
    tone: event.level === "error" ? "error" : event.level === "warn" ? "warning" : "neutral",
  }));
}

function formatTimelineCorrelation(event: DiagnosticEvent): string {
  return [
    event.sessionId ? `session ${compactId(event.sessionId)}` : null,
    event.playbackCycleId ? `cycle ${compactId(event.playbackCycleId)}` : null,
    event.providerAttemptId ? `provider ${compactId(event.providerAttemptId)}` : null,
    event.traceId ? `trace ${compactId(event.traceId)}` : null,
  ]
    .filter(Boolean)
    .join(", ");
}

function compactId(value: string): string {
  if (value.length <= 18) return value;
  return `${value.slice(0, 8)}…${value.slice(-6)}`;
}

function severityToTone(
  severity: DiagnosticsInsight["sessionVerdict"]["severity"],
): ShellPanelLine["tone"] {
  switch (severity) {
    case "healthy":
      return "success";
    case "degraded":
    case "recoverable":
      return "warning";
    case "blocked":
      return "error";
    default:
      return "neutral";
  }
}
