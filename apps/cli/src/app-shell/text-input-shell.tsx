import { Box, Text, useInput } from "ink";
import { useState } from "react";

import { useLineEditor } from "./line-editor";
import { plainModeEnabled } from "./plain-mode";
import { mountRootContent } from "./root-content-state";
import { LineEditorText } from "./shell-command-ui";
import { palette } from "./shell-theme";
import { PRESS } from "./stage/stage-parts";
import { noteLines, StageScreen } from "./stage/stage-screen";

export function TextInputShell({
  title,
  subtitle,
  initialValue,
  defaultValue,
  placeholder,
  label,
  onSubmit,
  onCancel,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly initialValue: string;
  readonly defaultValue?: string;
  readonly placeholder?: string;
  readonly label: string;
  readonly onSubmit: (value: string) => void;
  readonly onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const editor = useLineEditor({ value, onChange: setValue });
  const plain = plainModeEnabled();
  const canSubmit = Boolean(value.trim() || defaultValue?.trim());
  useInput((input, key) => {
    if (key.escape) return onCancel();
    if (key.return) {
      const typed = value.trim() || defaultValue?.trim() || "";
      if (typed) onSubmit(typed);
      return;
    }
    editor.handleInput(input, key);
  });
  return (
    <StageScreen
      title={title}
      lines={(width) => noteLines(subtitle, Math.min(width, 72)).length + 3}
      keys={[
        ...(canSubmit ? [{ key: "Enter", label: "save", press: PRESS.enter }] : []),
        { key: "Esc", label: "cancel", press: PRESS.escape },
      ]}
    >
      {({ width }) => (
        <>
          {noteLines(subtitle, Math.min(width, 72)).map((line) => (
            <Text key={line} color={palette.textDim}>
              {line}
            </Text>
          ))}
          <Box marginTop={1} flexShrink={0}>
            {plain ? (
              <Text>{`${label} (focused): `}</Text>
            ) : (
              <Text color={palette.muted}>{`${label}  `}</Text>
            )}
            <LineEditorText
              value={value}
              cursor={editor.cursor}
              focused
              placeholder={placeholder ?? label}
              maxWidth={Math.max(
                8,
                Math.min(72, width - (plain ? label.length + 12 : label.length + 2)),
              )}
            />
          </Box>
        </>
      )}
    </StageScreen>
  );
}

export function openTextInputShell({
  title,
  subtitle,
  initialValue = "",
  defaultValue,
  placeholder,
  label = "Name",
}: {
  title: string;
  subtitle: string;
  initialValue?: string;
  defaultValue?: string;
  placeholder?: string;
  label?: string;
}): Promise<string | null> {
  return mountRootContent<string | null>({
    kind: "picker",
    renderContent: (finish) => (
      <TextInputShell
        title={title}
        subtitle={subtitle}
        initialValue={initialValue}
        defaultValue={defaultValue}
        placeholder={placeholder}
        label={label}
        onSubmit={(value) => finish(value)}
        onCancel={() => finish(null)}
      />
    ),
    fallbackValue: null,
  }).result;
}
