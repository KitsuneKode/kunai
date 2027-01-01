import type { ShellFooterMode } from "./types";

export type ShellViewportKind = "browse" | "picker" | "playback";

export type OverlayPanelKind = "picker" | "line" | "dedicated" | "tracks";

export type ShellViewportBreakpoint = "narrow" | "medium" | "wide" | "blocked";
export type ShellTerminalProfile = "local" | "constrained";

export type ShellViewportPolicy = {
  columns: number;
  rows: number;
  terminalProfile: ShellTerminalProfile;
  breakpoint: ShellViewportBreakpoint;
  compact: boolean;
  ultraCompact: boolean;
  tooSmall: boolean;
  wideBrowse: boolean;
  mediumBrowse: boolean;
  previewRail: boolean;
  zen: boolean;
  minColumns: number;
  minRows: number;
  maxVisibleRows: number;
};

const GLOBAL_BLOCKED_MIN_COLS = 40;
const GLOBAL_BLOCKED_MIN_ROWS = 16;

/** Minimum dimensions per shell kind. */
const KIND_MINIMUMS: Record<ShellViewportKind, { minColumns: number; minRows: number }> = {
  browse: { minColumns: 40, minRows: 16 },
  picker: { minColumns: 40, minRows: 16 },
  playback: { minColumns: 40, minRows: 16 },
};

/**
 * Compute viewport policy for a given shell kind and terminal dimensions.
 *
 * Breakpoints:
 * - blocked: <40 cols or <16 rows → show resize blocker, no content
 * - narrow:  40–79 cols → single column, companion hidden, compact footer.
 *   Portrait phones (Termux, ~40–55 cols) land here; the old 60-column floor
 *   locked them out behind the blocker entirely.
 * - medium:  80–119 cols → compact companion below list
 * - wide:    120+ cols → full companion right pane with poster
 */
export function getShellViewportPolicy(
  kind: ShellViewportKind,
  columns: number,
  rows: number,
  options: {
    forceCompact?: boolean;
    terminalProfile?: ShellTerminalProfile;
    /**
     * Zen mode: collapse to a single column (no companion / preview rail) at any
     * width for ani-cli-style minimal chrome, without forking the layout math.
     * Never overrides the blocked breakpoint — a too-small terminal is still
     * too-small. Treated as "narrow" so every single-column caller path applies.
     */
    zen?: boolean;
  } = {},
): ShellViewportPolicy {
  const forceCompact = options.forceCompact ?? false;
  const terminalProfile = options.terminalProfile ?? "local";
  const zen = options.zen ?? false;

  const blocked =
    forceCompact || columns < GLOBAL_BLOCKED_MIN_COLS || rows < GLOBAL_BLOCKED_MIN_ROWS;
  // Zen forces the single-column ("narrow") track for any unblocked terminal, so
  // medium/wide companions and the preview rail never appear regardless of width.
  const narrow = !blocked && (zen || columns < 80);
  const medium = !blocked && !narrow && columns < 120;
  const wide = !blocked && !narrow && !medium;

  const breakpoint: ShellViewportBreakpoint = blocked
    ? "blocked"
    : narrow
      ? "narrow"
      : medium
        ? "medium"
        : "wide";

  // Legacy compat flags — derived from new breakpoints so existing callers still work
  const compact = blocked || narrow;
  const ultraCompact = blocked;

  // Browse companion flags
  // wideBrowse: right-pane companion at wide (120+) — kept as compat flag for existing callers
  // mediumBrowse: compact companion below list at medium (80–119) — kept as compat flag for existing callers
  const wideBrowse = !blocked && kind === "browse" && wide;
  const mediumBrowse = !blocked && kind === "browse" && medium;
  const previewRail =
    // Policy gate (120+): the wide breakpoint itself is 120, and the component
    // threshold in PreviewRail.model.ts must agree so Search does not fall back
    // to the raw details dump on exactly the width the design targets.
    wideBrowse && terminalProfile === "local" && columns >= 120 && rows >= GLOBAL_BLOCKED_MIN_ROWS;

  const { minColumns, minRows } = KIND_MINIMUMS[kind];
  const tooSmall = blocked || columns < minColumns || rows < minRows;

  const maxVisibleRowsBase = blocked || narrow ? 10 : medium ? 14 : 18;

  return {
    columns,
    rows,
    terminalProfile,
    breakpoint,
    compact,
    ultraCompact,
    tooSmall,
    wideBrowse,
    mediumBrowse,
    previewRail,
    zen,
    minColumns,
    minRows,
    maxVisibleRows: Math.max(5, rows - maxVisibleRowsBase),
  };
}

/**
 * Shared picker layout math used by checklist-shell and ink-shell picker mode.
 * Ensures consistent column widths, companion visibility, and list sizing.
 *
 * @param columns - terminal columns
 * @param rows    - terminal rows
 * @returns layout dimensions and visibility flags
 */
export function getPickerLayout(
  columns: number,
  rows: number,
): {
  innerWidth: number;
  listWidth: number | undefined;
  companionWidth: number;
  rowWidth: number;
  showCompanion: boolean;
  maxVisible: number;
} {
  const innerWidth = Math.max(24, columns - 8);
  // Companion appears at 120+ columns when there is enough vertical room
  const showCompanion = columns >= 120 && rows >= 26;
  const companionWidth = showCompanion ? Math.max(30, Math.floor(innerWidth * 0.32)) : 0;
  const listWidth = showCompanion ? Math.max(36, innerWidth - companionWidth - 3) : innerWidth;
  const rowWidth = Math.max(20, listWidth - 4);
  const maxVisible = Math.max(5, rows - (columns < 80 || rows < 20 ? 10 : columns < 120 ? 14 : 18));

  return { innerWidth, listWidth, companionWidth, rowWidth, showCompanion, maxVisible };
}

/** Columns reserved on each side of the app root. */
export const ROOT_HORIZONTAL_PADDING = 1;

/** Rows consumed by AppRoot header and padding above shell content. */
export const ROOT_CHROME_ROWS = 4;

/** Always reserve one line under AppHeader for transient alerts/toasts. */
export const TRANSIENT_ROW_SLOTS = 1;

/** Horizontal padding/margins consumed by the overlay host (cols - 8). */
export const OVERLAY_FRAME_COLS = 8;

const OVERLAY_CONTEXT_STRIP_ROWS = 1;
const OVERLAY_COMMAND_PALETTE_ROWS = 4;
const OVERLAY_DEDICATED_SHELL_HEADER_ROWS = 2;
const OVERLAY_INK_BUFFER_ROWS = 2;
const SCROLL_AFFORDANCE_ROWS = 2;

const OVERLAY_PANEL_CHROME_BY_KIND: Record<OverlayPanelKind, number> = {
  picker: 8,
  line: 4,
  dedicated: 4,
  tracks: 1,
};

export const FOOTER_TASK_ROWS = 1;
export const FOOTER_ACTION_ROWS = 1;
export const FOOTER_COMMAND_MODE_EXTRA_ROWS = 3;
export const FOOTER_MARGIN_ROWS = 1;

export function getFooterReservedRows(flags: {
  readonly mode?: ShellFooterMode;
  readonly commandMode?: boolean;
}): number {
  const mode = flags.mode ?? "detailed";
  const commandMode = flags.commandMode ?? false;
  if (commandMode) {
    return FOOTER_TASK_ROWS + FOOTER_COMMAND_MODE_EXTRA_ROWS + FOOTER_MARGIN_ROWS;
  }
  if (mode === "minimal") {
    return FOOTER_TASK_ROWS + FOOTER_MARGIN_ROWS;
  }
  return FOOTER_TASK_ROWS + FOOTER_ACTION_ROWS + FOOTER_MARGIN_ROWS;
}

export function getOverlayHostChromeRows(flags: {
  readonly commandMode: boolean;
  readonly dedicatedShell?: boolean;
}): number {
  let rows = OVERLAY_CONTEXT_STRIP_ROWS;
  if (flags.dedicatedShell) {
    rows += OVERLAY_DEDICATED_SHELL_HEADER_ROWS;
  }
  if (flags.commandMode) {
    rows += OVERLAY_COMMAND_PALETTE_ROWS;
  }
  return rows;
}

export function getOverlayPanelChromeRows(kind: OverlayPanelKind): number {
  return OVERLAY_PANEL_CHROME_BY_KIND[kind];
}

export function resolveOverlayPanelKind(overlayType: string): OverlayPanelKind {
  if (overlayType === "tracks_panel") return "tracks";
  if (
    overlayType === "history" ||
    overlayType === "queue" ||
    overlayType === "notifications" ||
    overlayType === "downloads"
  ) {
    return "dedicated";
  }
  if (
    overlayType === "help" ||
    overlayType === "guide" ||
    overlayType === "about" ||
    overlayType === "diagnostics" ||
    overlayType === "details"
  ) {
    return "line";
  }
  return "picker";
}

export function getOverlayContentViewport(input: {
  readonly terminalRows: number;
  readonly terminalCols: number;
  readonly overlayChromeRows: number;
  readonly commandMode?: boolean;
  readonly footerMode?: ShellFooterMode;
}): {
  readonly contentRows: number;
  readonly contentColumns: number;
  readonly chromeRows: number;
} {
  const commandMode = input.commandMode ?? false;
  const footerRows = getFooterReservedRows({
    mode: input.footerMode ?? "detailed",
    commandMode,
  });
  const contentRows = Math.max(
    1,
    input.terminalRows -
      ROOT_CHROME_ROWS -
      TRANSIENT_ROW_SLOTS -
      input.overlayChromeRows -
      footerRows -
      SCROLL_AFFORDANCE_ROWS -
      OVERLAY_INK_BUFFER_ROWS,
  );
  const contentColumns = Math.max(24, input.terminalCols - OVERLAY_FRAME_COLS);

  return {
    contentRows,
    contentColumns,
    chromeRows: input.overlayChromeRows,
  };
}

export function getOverlayListMaxVisible(input: {
  readonly terminalRows: number;
  readonly terminalCols?: number;
  readonly overlayChromeRows: number;
  readonly panelKind?: OverlayPanelKind;
  readonly commandMode?: boolean;
  readonly footerMode?: ShellFooterMode;
}): number {
  const panelKind = input.panelKind ?? "picker";
  const viewport = getOverlayContentViewport({
    terminalRows: input.terminalRows,
    terminalCols: input.terminalCols ?? 80,
    overlayChromeRows: input.overlayChromeRows,
    commandMode: input.commandMode,
    footerMode: input.footerMode,
  });
  const panelChrome = getOverlayPanelChromeRows(panelKind);
  return Math.max(1, Math.min(18, viewport.contentRows - panelChrome));
}

const PICKER_BASE_CHROME_ROWS = 4;
const PICKER_FOOTER_ROWS = 3;
const PICKER_INK_BUFFER_ROWS = 1;

export function getPickerChromeRows(flags: {
  readonly hasSubtitle: boolean;
  readonly commandMode: boolean;
  readonly extraRows?: number;
}): number {
  let rows = PICKER_BASE_CHROME_ROWS + (flags.extraRows ?? 0);
  if (flags.hasSubtitle) rows += 1;
  if (flags.commandMode) rows += 4;
  return rows;
}

export function getPickerListMaxVisible(
  rows: number,
  chromeRows: number,
  rootHeaderRows: number = ROOT_CHROME_ROWS,
): number {
  const available =
    rows -
    rootHeaderRows -
    chromeRows -
    PICKER_FOOTER_ROWS -
    PICKER_INK_BUFFER_ROWS -
    SCROLL_AFFORDANCE_ROWS;
  return Math.max(1, available);
}

export function getCommandPaletteVisibleCommandCount({
  maxRows,
  totalMatches,
  grouped,
}: {
  readonly maxRows: number;
  readonly totalMatches: number;
  readonly grouped: boolean;
}): number {
  if (totalMatches <= 0) return 0;
  const groupHeaderRows = grouped ? 3 : 0;
  // The ▲/▼ scroll-affordance lines are always rendered (as blank placeholders
  // when inactive) so paging never shifts the palette vertically — reserve both.
  const scrollIndicatorRows = 2;
  const available = maxRows - groupHeaderRows - scrollIndicatorRows;
  return Math.max(1, Math.min(totalMatches, available));
}
