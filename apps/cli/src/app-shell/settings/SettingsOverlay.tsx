import { Box, Text } from "ink";
import React from "react";

import { MouseTarget } from "../mouse/MouseRegions";
import { plainModeEnabled } from "../plain-mode";
import { LineEditorText } from "../shell-command-ui";
import { wrapText } from "../shell-text";
import { palette } from "../shell-theme";
import { choicesNeedAside, StageChoices } from "../stage/stage-choices";
import { StagePage, type StagePageSpace } from "../stage/stage-page";
import { PRESS, StageActions, type StageKey } from "../stage/stage-parts";
import { StageScreen } from "../stage/stage-screen";
import { themeChips } from "../theme-chips";
import { listSettingsTabLabels } from "./build-page";
import { buildSettingsSubmenuView } from "./build-submenu";
import { selectableSettingsRows } from "./navigation";
import type { SettingsPointerEvent } from "./pointer";
import { KEYSTROKE_ONLY_SETTING } from "./pointer";
import { settingLine, SettingsRows } from "./settings-rows";
import type {
  BuiltSettingsPage,
  BuiltSettingsRow,
  SettingRowDef,
  SettingsRegistryContext,
  SettingsUiState,
} from "./types";

const UP_DOWN: StageKey = { key: "↑ ↓", label: "choose" };

function rowKeys(row: BuiltSettingsRow | undefined, sections: boolean): readonly StageKey[] {
  const kind = row?.def.kind;
  const consent = row?.def.id === KEYSTROKE_ONLY_SETTING;
  const verb =
    kind === "boolean"
      ? row?.valueSummary === "on"
        ? "turn off"
        : "turn on"
      : kind === "action"
        ? "run"
        : kind === "enum" && row?.def.kind === "enum" && row.def.presentation === "segment"
          ? "next"
          : "change";
  return [
    // Consent is typed. Naming the key is fine, pressing it for a click is not.
    ...(row ? [{ key: "Enter", label: verb, ...(consent ? null : { press: PRESS.enter }) }] : []),
    ...(sections ? [{ key: "Tab", label: "next page", press: PRESS.tab }] : []),
    { key: "/", label: "find", press: PRESS.slash },
    { key: "Esc", label: "back", press: PRESS.escape },
  ];
}

export const SettingsOverlay = React.memo(function SettingsOverlay({
  page,
  state,
  registryCtx,
  space,
  error,
  status = null,
  cancellable = false,
  pointer,
  onConfirmChoice,
  panel,
}: {
  readonly page: BuiltSettingsPage;
  readonly state: SettingsUiState;
  readonly registryCtx: SettingsRegistryContext;
  readonly space: StagePageSpace;
  readonly error: string | null;
  readonly status?: string | null;
  /** The action that is running can be stopped. */
  readonly cancellable?: boolean;
  readonly pointer?: (event: SettingsPointerEvent) => void;
  readonly onConfirmChoice?: (keep: boolean) => void;
  readonly panel?: React.ReactNode;
}) {
  const notice = error ?? status;
  const noticeColor = error ? palette.dangerText : undefined;
  const inputDef =
    state.inputMode.active && state.inputMode.settingId
      ? page.defById.get(state.inputMode.settingId)
      : null;

  if (state.inputMode.active && inputDef?.kind === "text" && !panel) {
    if (state.inputMode.confirm) {
      const confirm = state.inputMode.confirm;
      const labels = confirm.defaultKeep ? ["Keep source", "Discard"] : ["Discard", "Keep source"];
      return (
        <SettingsTextConfirmation
          title={inputDef.label}
          summary={confirm.summary}
          labels={labels}
          selected={confirm.choiceIndex}
          onRun={
            onConfirmChoice
              ? (index) => onConfirmChoice(confirm.defaultKeep ? index === 0 : index === 1)
              : undefined
          }
        />
      );
    }
    return (
      <SettingsTyping
        def={inputDef}
        buffer={state.inputMode.buffer}
        checking={state.inputMode.checking === true}
        notice={notice}
        noticeColor={noticeColor}
      />
    );
  }

  if (state.submenuId) {
    const submenu = buildSettingsSubmenuView(state.submenuId, registryCtx, page.defById);
    if (!submenu) return null;
    const reorder = page.defById.get(state.submenuId)?.kind === "reorder";
    const choices =
      state.submenuId === "theme"
        ? submenu.choices.map((choice) => ({ ...choice, chips: themeChips(choice.value) }))
        : submenu.choices;
    const index = Math.max(0, Math.min(state.selectedIndex, choices.length - 1));
    const guidance = wrapText(submenu.subtitle, Math.min(space.width, 96), 3);
    return (
      <StagePage
        active={pointer !== undefined}
        name={submenu.title}
        space={space}
        notice={notice}
        noticeColor={noticeColor}
        panel={panel}
        keys={
          reorder
            ? [
                UP_DOWN,
                { key: "[ ]", label: "move up or down" },
                { key: "Esc", label: "back", press: PRESS.escape },
              ]
            : [
                { key: "Enter", label: "choose", press: PRESS.enter },
                { key: "Esc", label: "back", press: PRESS.escape },
              ]
        }
      >
        {guidance.length > 0 ? (
          <Box flexDirection="column" marginBottom={1} flexShrink={0}>
            {guidance.map((line) => (
              <Text key={line} color={palette.textDim}>
                {line}
              </Text>
            ))}
          </Box>
        ) : null}
        <StageChoices
          id="settings:choice"
          choices={choices}
          index={index}
          space={space}
          rows={Math.max(1, space.rows - (guidance.length > 0 ? guidance.length + 1 : 0))}
          beside={choicesNeedAside(choices, space)}
          keyOf={(choice) => choice.value}
          active={Boolean(pointer)}
          onPick={(at) => {
            const choice = choices[at];
            if (choice) pointer?.({ type: "choice", value: choice.value });
          }}
          onMove={(at) => pointer?.({ type: "scroll", direction: at < index ? "up" : "down" })}
        />
      </StagePage>
    );
  }

  const searching = state.searchQuery.trim() !== "";
  const labels = listSettingsTabLabels(registryCtx, space.width);
  const tabs = labels.map((label, index) => ({ id: String(index), label }));
  const empty = searching && selectableSettingsRows(page).length === 0;
  const row = empty ? undefined : page.rows[state.selectedIndex];
  const beside = space.split;
  return (
    <MouseTarget
      id="settings:rows"
      active={Boolean(pointer)}
      flexGrow={1}
      onWheel={(direction) => pointer?.({ type: "scroll", direction })}
    >
      <StagePage
        // Nothing leaves the page mid-action, except the button that stops it.
        active={pointer !== undefined || (state.busy && cancellable === true)}
        name="Settings"
        find={
          state.searchFocused || searching
            ? {
                value: state.searchQuery,
                cursor: state.searchQuery.length,
                focused: state.searchFocused,
              }
            : undefined
        }
        tabs={searching ? undefined : tabs}
        tab={String(state.activeSectionIndex)}
        onTab={
          pointer ? (id) => pointer({ type: "section", index: Number.parseInt(id, 10) }) : undefined
        }
        space={space}
        notice={
          state.busy
            ? (status ?? "Working")
            : (notice ?? (row && !beside ? settingLine(row) : null))
        }
        noticeColor={noticeColor}
        panel={panel}
        keys={
          state.busy
            ? cancellable
              ? [{ key: "Esc", label: "stop", press: PRESS.escape }]
              : []
            : state.searchFocused
              ? [
                  { key: "Enter", label: "done", press: PRESS.enter },
                  { key: "Esc", label: "clear", press: PRESS.escape },
                ]
              : rowKeys(row, tabs.length > 1 && !searching)
        }
      >
        {empty ? (
          <Text color={palette.muted}>{`No setting called ${state.searchQuery.trim()}`}</Text>
        ) : (
          <SettingsRows
            page={page}
            selectedIndex={state.selectedIndex}
            searching={searching}
            space={space}
            beside={beside}
            pointer={pointer}
          />
        )}
      </StagePage>
    </MouseTarget>
  );
});

/** One value to type, on a page of its own. */
function SettingsTyping({
  def,
  buffer,
  checking,
  notice,
  noticeColor,
}: {
  readonly def: Extract<SettingRowDef, { kind: "text" }>;
  readonly buffer: string;
  readonly checking: boolean;
  readonly notice: string | null;
  readonly noticeColor?: string;
}) {
  const plain = plainModeEnabled();
  const shown = def.sensitive
    ? plain && buffer
      ? `(${buffer.length} characters hidden)`
      : "•".repeat(Math.min(buffer.length, 24))
    : buffer;
  const note = (width: number) => wrapText(def.detail ?? "", Math.min(width, 72), 6);
  return (
    <StageScreen
      title={def.label}
      lines={(width) => note(width).length + 5}
      keys={
        checking
          ? [{ key: "Esc", label: "cancel", press: PRESS.escape }]
          : [
              { key: "Enter", label: def.summarize ? "add" : "save", press: PRESS.enter },
              { key: "Esc", label: "cancel", press: PRESS.escape },
              { key: "Ctrl+U", label: "clear", press: "\x15" },
            ]
      }
    >
      {({ width }) => (
        <>
          {note(width).map((line) => (
            <Text key={line} color={palette.textDim}>
              {line}
            </Text>
          ))}
          <Box marginTop={1} flexShrink={0}>
            {plain ? <Text>Input (focused): </Text> : null}
            <LineEditorText
              value={shown}
              cursor={shown.length}
              focused={!checking}
              placeholder={def.placeholder}
              maxWidth={Math.max(8, width - (plain ? 17 : 0))}
            />
          </Box>
          {checking ? (
            <Box marginTop={1} flexShrink={0}>
              <Text color={palette.textDim}>Checking source…</Text>
            </Box>
          ) : notice ? (
            <Box marginTop={1} flexShrink={0}>
              <Text color={noticeColor ?? palette.textDim}>{notice}</Text>
            </Box>
          ) : null}
        </>
      )}
    </StageScreen>
  );
}

/** One-line manifest summary and keep/discard choice before storing a pasted source. */
function SettingsTextConfirmation({
  title,
  summary,
  labels,
  selected,
  onRun,
}: {
  readonly title: string;
  readonly summary: string;
  readonly labels: readonly string[];
  readonly selected: number;
  readonly onRun?: (index: number) => void;
}) {
  const lines = (width: number) => wrapText(summary, Math.min(width, 72), 4);
  return (
    <StageScreen
      title={title}
      lines={(width) => lines(width).length + 4}
      keys={[
        { key: "←→", label: "choose" },
        { key: "Enter", label: "confirm", press: PRESS.enter },
        { key: "Esc", label: "discard", press: PRESS.escape },
      ]}
    >
      {({ width }) => (
        <>
          {lines(width).map((line) => (
            <Text key={line} color={palette.text}>
              {line}
            </Text>
          ))}
          <Box marginTop={1} flexShrink={0}>
            <StageActions
              id="settings:text-confirm"
              labels={labels}
              selected={selected}
              active={Boolean(onRun)}
              onRun={(index) => onRun?.(index)}
            />
          </Box>
        </>
      )}
    </StageScreen>
  );
}
