export type ShellViewportKind = "browse" | "picker" | "playback";

export type ShellViewportBreakpoint = "narrow" | "medium" | "wide" | "blocked";

export type ShellViewportPolicy = {
  columns: number;
  rows: number;
  breakpoint: ShellViewportBreakpoint;
  compact: boolean;
  ultraCompact: boolean;
  tooSmall: boolean;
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
    /**
     * Zen mode: collapse to a single column (no companion) at any
     * width for ani-cli-style minimal chrome, without forking the layout math.
     * Never overrides the blocked breakpoint — a too-small terminal is still
     * too-small. Treated as "narrow" so every single-column caller path applies.
     */
    zen?: boolean;
  } = {},
): ShellViewportPolicy {
  const forceCompact = options.forceCompact ?? false;
  const zen = options.zen ?? false;

  const blocked =
    forceCompact || columns < GLOBAL_BLOCKED_MIN_COLS || rows < GLOBAL_BLOCKED_MIN_ROWS;
  // Zen forces the single-column ("narrow") track for any unblocked terminal, so
  // medium/wide companions never appear regardless of width.
  const narrow = !blocked && (zen || columns < 80);
  const medium = !blocked && !narrow && columns < 120;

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

  const { minColumns, minRows } = KIND_MINIMUMS[kind];
  const tooSmall = blocked || columns < minColumns || rows < minRows;

  const maxVisibleRowsBase = blocked || narrow ? 10 : medium ? 14 : 18;

  return {
    columns,
    rows,
    breakpoint,
    compact,
    ultraCompact,
    tooSmall,
    zen,
    minColumns,
    minRows,
    maxVisibleRows: Math.max(5, rows - maxVisibleRowsBase),
  };
}

/** Columns reserved on each side of the app root. */
export const ROOT_HORIZONTAL_PADDING = 1;

/** Always reserve one line under AppHeader for transient alerts/toasts. */
export const TRANSIENT_ROW_SLOTS = 1;
