import { Box, Text } from "ink";
import React from "react";

import { plainModeEnabled } from "../plain-mode";
import { sanitizeTerminalText, truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import type { ConfirmStripState } from "./ConfirmStrip.model";

function capitalize(value: string): string {
  return value.length === 0 ? value : value.charAt(0).toUpperCase() + value.slice(1);
}

/** The question a page is asking now, for one that has its own place to put it. */
export function confirmLine(
  state: ConfirmStripState,
): { readonly text: string; readonly color: string } | null {
  if (state.kind === "idle") return null;
  const label = sanitizeTerminalText(state.label);
  if (state.kind === "armed") {
    return { text: `${capitalize(state.verb)} ${label}?`, color: palette.warn };
  }
  if (state.kind === "executing") {
    const executing = state.executingLabel ?? `${capitalize(state.verb)} ${label}`;
    return { text: sanitizeTerminalText(executing), color: palette.textDim };
  }
  return { text: sanitizeTerminalText(state.message), color: palette.dangerText };
}

function plainStripLines(state: Exclude<ConfirmStripState, { kind: "idle" }>): readonly string[] {
  const label = sanitizeTerminalText(state.label);
  if (state.kind === "armed") {
    return ["Focus: Confirmation", `Confirm: ${capitalize(state.verb)} ${label}?`];
  }
  if (state.kind === "executing") {
    const executing = state.executingLabel ?? `${capitalize(state.verb)} ${label}`;
    return [`Focus: Confirmation`, `Status: ${sanitizeTerminalText(executing)}…`];
  }
  return ["Focus: Confirmation", `Error: ${sanitizeTerminalText(state.message)}`];
}

/** Presentation for the destructive-confirmation state machine. */
export const ConfirmStrip = React.memo(function ConfirmStrip({
  state,
  width,
}: {
  readonly state: ConfirmStripState;
  readonly width?: number;
}) {
  if (state.kind === "idle") return null;
  if (plainModeEnabled()) {
    return (
      <Box flexDirection="column" marginTop={1}>
        {plainStripLines(state).map((line) => (
          <Text key={line} color={line.startsWith("Error:") ? palette.dangerText : palette.text}>
            {width ? truncateLine(line, width) : line}
          </Text>
        ))}
      </Box>
    );
  }
  const line = confirmLine(state);
  if (!line) return null;
  return (
    <Box marginTop={1}>
      <Text color={line.color}>{width ? truncateLine(line.text, width) : line.text}</Text>
    </Box>
  );
});
