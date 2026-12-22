import { useLineEditor, type LineEditorKey } from "@/app-shell/line-editor";
import { requestAppShutdown } from "@/app/session/shutdown-request";
import type { LocalTitleEntry } from "@/domain/palette/local-title-index";
import { Box, Text, useInput } from "ink";
import React from "react";

import type { AppCommandId, ResolvedAppCommand } from "./commands";
import { isHardGlobalQuit, routeShellInput } from "./input-router";
import { plainModeEnabled } from "./plain-mode";
import { useRootContentSuspended } from "./RootContentSuspension";
import { useShellInput } from "./shell-command-input";
import { ShellCommandModeProvider } from "./shell-command-mode";
import {
  getPlaybackCommandPaletteMaxVisible,
  resolveCommandPaletteWidth,
} from "./shell-command-model";
import { CommandPalette, LineEditorText } from "./shell-command-ui";
import { ShellFooter } from "./shell-primitives";
import { measureColumns, truncateLine } from "./shell-text";
import { palette, statusColor } from "./shell-theme";
import { stageMargin } from "./stage/stage-parts";
import { useStageState } from "./stage/stage-store";
import type { FooterAction, ShellAction, ShellFooterMode, ShellStatus } from "./types";
import { useShellDimensions } from "./use-viewport-policy";

type ShellFrameInputKey = Parameters<Parameters<typeof useInput>[0]>[1];

function isEnabledFooterOwnedLetter(
  input: string,
  footerActions: readonly FooterAction[],
): boolean {
  if (!/^[a-z]$/iu.test(input)) return false;
  const normalized = input.toLowerCase();
  return footerActions.some(
    (action) =>
      action.key === normalized && action.disabled !== true && action.action !== undefined,
  );
}

export function ShellFrame({
  eyebrow: _eyebrow,
  title,
  subtitle,
  status,
  footerTask,
  footerActions,
  footerMode,
  commands,
  inputLocked = false,
  letterKeysHandledExternally = false,
  escapeAction,
  onUnhandledInput,
  onFooterAction,
  onResolve,
  localTitles,
  onTitlePick,
  onPaletteCommand,
  children,
  terminalWidth: terminalWidthProp,
  terminalRows: terminalRowsProp,
  contentOnlyChrome = false,
  stage = false,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  /** When true, omit the inner title/subtitle band — AppHeader owns chrome. */
  contentOnlyChrome?: boolean;
  /** Side margins, one row of keys, and room for a picture behind the text. */
  stage?: boolean;
  status?: ShellStatus;
  footerTask: string;
  footerActions: readonly FooterAction[];
  footerMode?: ShellFooterMode;
  commands: readonly ResolvedAppCommand[];
  inputLocked?: boolean;
  letterKeysHandledExternally?: boolean;
  escapeAction?: ShellAction | null;
  onFooterAction?: (action: FooterAction) => void;
  onUnhandledInput?: (input: string, key: ShellFrameInputKey) => void;
  onResolve: (action: ShellAction) => void;
  /** Local title source — consulted once per palette open for the JUMP TO section. */
  localTitles?: () => readonly LocalTitleEntry[];
  onTitlePick?: (entry: LocalTitleEntry) => void;
  /** Fires only when a command is picked from the palette — bound with the surface's tip surface. */
  onPaletteCommand?: (commandId: AppCommandId) => void;
  children: React.ReactNode;
  terminalWidth?: number;
  terminalRows?: number;
}) {
  const rootContentSuspended = useRootContentSuspended();
  const inputDisabled = inputLocked || rootContentSuspended;

  useInput((input, key) => {
    if (inputDisabled) return;
    if (isHardGlobalQuit(input, key)) {
      requestAppShutdown({ reason: "SIGINT", exitCode: 130 });
    }
  });

  const {
    commandMode,
    commandInput,
    commandCursor,
    highlightedIndex,
    titleMatches,
    palettePointer,
    activateFooterAction,
  } = useShellInput({
    footerActions,
    commands,
    disabled: inputDisabled,
    letterKeysHandledExternally,
    escapeAction,
    onResolve,
    localTitles,
    onTitlePick,
    onPaletteCommand,
    onFooterAction,
  });

  useInput((input, key) => {
    if (inputDisabled || commandMode) return;
    if (input === "?") {
      onResolve("help");
      return;
    }
    if (!letterKeysHandledExternally && isEnabledFooterOwnedLetter(input, footerActions)) {
      return;
    }
    onUnhandledInput?.(input, key);
  });

  const plain = plainModeEnabled();
  const { picture } = useStageState();
  const { cols: shellCols, rows: shellRows } = useShellDimensions();
  const cols = terminalWidthProp ?? shellCols;
  const rows = terminalRowsProp ?? shellRows;
  const margin = stage && !plain ? stageMargin(cols) : 0;
  const commandWidth = resolveCommandPaletteWidth(cols - margin * 2);
  const statusLabel = status?.label;
  const statusWidth = statusLabel ? measureColumns(statusLabel) : 0;
  const titleWidth = Math.max(12, cols - statusWidth - (statusLabel ? 3 : 0));
  const subtitleWidth = Math.max(12, cols - 2);

  return (
    <Box
      flexDirection="column"
      flexGrow={1}
      justifyContent="space-between"
      backgroundColor={plain || picture ? undefined : palette.bg}
      paddingX={margin}
    >
      <Box flexDirection="column" flexGrow={1}>
        {contentOnlyChrome ? null : plain ? (
          <>
            <Text bold color={palette.text}>
              {statusLabel ? `${title} (Status: ${statusLabel})` : title}
            </Text>
            {subtitle ? <Text color={palette.muted}>{subtitle}</Text> : null}
          </>
        ) : (
          <>
            <Box justifyContent="space-between">
              <Text bold color={palette.text}>
                {truncateLine(title, titleWidth)}
              </Text>
              {statusLabel ? <Text color={statusColor(status.tone)}>{statusLabel}</Text> : null}
            </Box>
            <Text color={palette.muted}>{truncateLine(subtitle, subtitleWidth)}</Text>
          </>
        )}
        <Box marginTop={contentOnlyChrome ? 0 : 1} flexDirection="column" flexGrow={1}>
          <ShellCommandModeProvider open={commandMode}>{children}</ShellCommandModeProvider>
        </Box>
      </Box>

      <Box flexDirection="column">
        {commandMode ? (
          <CommandPalette
            pointer={palettePointer}
            input={commandInput}
            cursor={commandCursor}
            commands={commands}
            titleMatches={titleMatches}
            highlightedIndex={highlightedIndex}
            maxVisible={getPlaybackCommandPaletteMaxVisible(rows)}
            width={commandWidth}
          />
        ) : null}

        <ShellFooter
          taskLabel={footerTask}
          actions={footerActions}
          mode={footerMode}
          commandMode={commandMode && !inputDisabled}
          terminalWidth={cols - margin * 2}
          line={stage}
          onActivate={!inputDisabled && !commandMode ? activateFooterAction : undefined}
        />
      </Box>
    </Box>
  );
}

export function InputField({
  label,
  value,
  onChange,
  onSubmit,
  placeholder,
  focus = true,
  hint,
  maxWidth,
  onRedraw,
  terminalWidth: terminalWidthProp,
  ignoreInput,
  ghostSuffix,
  cursorRef,
  dense = false,
  line = false,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  focus?: boolean;
  hint?: string;
  maxWidth?: number;
  onRedraw?: () => void;
  terminalWidth?: number;
  /** When true, skip line-editor handling (parent surface owns the chord). */
  ignoreInput?: (input: string, key: LineEditorKey) => boolean;
  /** Dim type-ahead completion rendered after an end-of-line cursor. */
  ghostSuffix?: string;
  /** Latest editor cursor written here so the parent can test end-of-line. */
  cursorRef?: { current: number };
  /** Compact narrow-terminal chrome: field icon, input row, and underline only. */
  dense?: boolean;
  /** One row and nothing else: the prompt and what is typed. */
  line?: boolean;
}) {
  const { cols } = useShellDimensions();
  const fieldWidth = Math.max(20, maxWidth ?? (terminalWidthProp ?? cols) - 8);
  const textWidth = Math.max(4, fieldWidth - 8);
  const renderedHint = hint ? truncateLine(hint, Math.max(12, fieldWidth - 4)) : undefined;
  const editor = useLineEditor({
    value,
    onChange,
    onSubmit,
    onRedraw,
    focus,
  });
  if (cursorRef) cursorRef.current = editor.cursor;
  const rootContentSuspended = useRootContentSuspended();

  useInput((input, key) => {
    if (!focus || rootContentSuspended) return;
    if (ignoreInput?.(input, key)) return;
    const route = routeShellInput(input, key, { textInputFocused: focus });
    if (route.owner === "hard-global") {
      requestAppShutdown({ reason: "SIGINT", exitCode: 130 });
    }
    if (
      route.command === "open-command-palette" ||
      key.escape ||
      key.upArrow ||
      key.downArrow ||
      key.tab
    ) {
      return;
    }
    editor.handleInput(input, key);
  });

  const plain = plainModeEnabled();
  if (plain) {
    return (
      <Box marginTop={1} flexDirection="column" flexShrink={0}>
        <Text color={palette.text} bold={focus}>
          {`${label}${focus ? " (focused)" : ""}: ${value || placeholder || ""}`}
        </Text>
        {renderedHint ? <Text color={palette.muted}>{renderedHint}</Text> : null}
      </Box>
    );
  }

  if (line) {
    return (
      <Box flexShrink={0}>
        <Text bold color={focus ? palette.accent : palette.muted}>
          {"❯ "}
        </Text>
        <LineEditorText
          value={value}
          cursor={editor.cursor}
          focused={focus}
          placeholder={placeholder}
          maxWidth={Math.max(4, (maxWidth ?? cols) - 3)}
          ghostSuffix={ghostSuffix}
        />
      </Box>
    );
  }

  if (dense) {
    return (
      <Box marginTop={1} flexDirection="column" flexShrink={0}>
        <Box paddingX={1} flexShrink={0}>
          <Text color={focus ? palette.accent : palette.dim}>{focus ? "⌕ " : "› "}</Text>
          <LineEditorText
            value={value}
            cursor={editor.cursor}
            focused={focus}
            placeholder={`${label}…`}
            maxWidth={textWidth}
            ghostSuffix={ghostSuffix}
          />
        </Box>
        <Box flexShrink={0}>
          <Text color={focus ? palette.accent : palette.dim} dimColor>
            {"─".repeat(Math.max(4, fieldWidth))}
          </Text>
        </Box>
      </Box>
    );
  }

  return (
    <Box marginTop={1} flexDirection="column" flexShrink={0}>
      <Box flexShrink={0}>
        <Text color={palette.muted}>{label}</Text>
      </Box>
      <Box marginTop={1} flexDirection="column" flexShrink={0}>
        <Box paddingX={1} flexShrink={0}>
          <Text color={focus ? palette.accent : palette.dim}>{focus ? "⌕ " : "› "}</Text>
          <LineEditorText
            value={value}
            cursor={editor.cursor}
            focused={focus}
            placeholder={placeholder}
            maxWidth={textWidth}
            ghostSuffix={ghostSuffix}
          />
        </Box>
        <Box flexShrink={0}>
          <Text color={focus ? palette.accent : palette.dim} dimColor>
            {"─".repeat(Math.max(4, fieldWidth))}
          </Text>
        </Box>
      </Box>
      {renderedHint ? (
        <Box marginTop={1} flexShrink={0}>
          <Text color={palette.dim} dimColor>
            {renderedHint}
          </Text>
        </Box>
      ) : null}
    </Box>
  );
}
