// What's missing, said once, in one line
//
// Three rules keep it from becoming the warning banner people learn to ignore:
//
//   1. Derived at render from the live snapshot, never stored. Checking again
//      clears it; nothing has to be dismissed for it to go away.
//   2. Context-gated. An issue that cannot affect this session's mode is not
//      raised: no ffmpeg warning when downloads are off, no curl-impersonate
//      warning outside anime mode.
//   3. It says what breaks, not that something is missing. `/setup` has the fix.

import type { CapabilitySnapshot } from "@/ui";
import { Text } from "ink";
import React from "react";

import { buildDependencyRows, selectStartupIssueRows } from "./dependency-rows";
import { plainModeEnabled } from "./plain-mode";
import { sanitizeTerminalText } from "./shell-text";
import { palette } from "./shell-theme";

export function CapabilityIssueStrip({
  snapshot,
  mode,
  downloadsEnabled,
}: {
  readonly snapshot: CapabilitySnapshot;
  readonly mode: "series" | "anime" | "youtube";
  readonly downloadsEnabled: boolean;
}) {
  const [row] = selectStartupIssueRows(buildDependencyRows(snapshot), { mode, downloadsEnabled });
  if (!row) return null;
  return (
    <Text color={palette.warn} wrap="truncate">
      {plainModeEnabled() ? "Warning: " : "△ "}
      <Text color={palette.text}>/setup</Text>
      {`  ${row.name} is missing. ${sanitizeTerminalText(row.consequence ?? "")}`}
    </Text>
  );
}
