import { hasCurrentLabel } from "@/domain/current-label";
import { Text } from "ink";
import type { ReactNode } from "react";

import { useRowTap } from "./mouse/row-tap";
import { palette, statusColor } from "./shell-theme";
import { StageChoices } from "./stage/stage-choices";
import { StagePage, type StageFind, useStagePageSpace } from "./stage/stage-page";
import { PRESS } from "./stage/stage-parts";
import type { ShellPickerOption } from "./types";

/** The source in use says so, along with how it is doing once there is something to say. */
function sourceState(option: ShellPickerOption<string>): string | undefined {
  if (!hasCurrentLabel(option.label)) return option.badge;
  return option.badge && option.tone !== "neutral" ? `in use, ${option.badge}` : "in use";
}

/** Which source to play from, and how each one has been doing. */
export function SourcePicker({
  options,
  index,
  find,
  panel,
  onSelect,
  onActivate,
}: {
  readonly options: readonly ShellPickerOption<string>[];
  readonly index: number;
  readonly find: StageFind;
  readonly panel?: ReactNode;
  readonly onSelect?: (index: number) => void;
  readonly onActivate?: (index: number) => void;
}) {
  const space = useStagePageSpace();
  const tapRow = useRowTap<number>();
  const at = Math.max(0, Math.min(index, options.length - 1));
  const focused = options[at];
  const filtering = find.value !== "";
  return (
    <StagePage
      name="Sources"
      find={find}
      space={space}
      notice={space.split ? null : focused?.previewBody}
      panel={panel}
      keys={[
        ...(focused
          ? [
              {
                key: "Enter",
                label: hasCurrentLabel(focused.label) ? "keep" : "use this one",
                press: PRESS.enter,
              },
            ]
          : []),
        { key: "/", label: "commands", press: PRESS.slash },
        { key: "Esc", label: filtering ? "clear" : "back", press: PRESS.escape },
      ]}
    >
      {focused ? (
        <StageChoices
          id="source-picker:row"
          // Without a side panel the line under the list says it for the row in focus.
          choices={options.map((option) => ({
            ...option,
            detail: space.split ? option.previewBody : undefined,
          }))}
          index={at}
          space={space}
          rows={space.rows}
          beside={space.split}
          keyOf={(_option, row) => String(row)}
          ends={(_row, option) => sourceState(option)}
          endColorOf={(option) => {
            if (option.tone && option.tone !== "neutral") return statusColor(option.tone);
            return hasCurrentLabel(option.label) ? palette.accent : palette.muted;
          }}
          active={Boolean(onSelect && onActivate)}
          onPick={(row) => {
            if (tapRow(row, row === at) === "activate") onActivate?.(row);
            else onSelect?.(row);
          }}
          onMove={onSelect}
        />
      ) : (
        <Text color={palette.muted}>
          {filtering ? `No source called ${find.value.trim()}` : "No sources here"}
        </Text>
      )}
    </StagePage>
  );
}
