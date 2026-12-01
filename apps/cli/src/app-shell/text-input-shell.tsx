import { Box, Text, useInput } from "ink";
import { useCallback, useState } from "react";

import { mountRootContent } from "./root-content-state";
import { InputField } from "./shell-frame";
import { ShellFooter } from "./shell-primitives";
import { clearShellScreenArtifacts } from "./shell-screen-clear";
import { truncateLine } from "./shell-text";
import { palette } from "./shell-theme";
import { useShellDimensions } from "./use-viewport-policy";

function TextInputShell({
  title,
  subtitle,
  initialValue,
  placeholder,
  label,
  onSubmit,
  onCancel,
}: {
  title: string;
  subtitle: string;
  initialValue: string;
  placeholder?: string;
  label: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const { cols } = useShellDimensions();
  const clearTextInputScreen = useCallback(() => {
    clearShellScreenArtifacts();
  }, []);

  useInput((_input, key) => {
    if (key.escape) {
      onCancel();
    }
  });

  return (
    <Box flexDirection="column" paddingX={1} flexGrow={1}>
      <Box flexDirection="column" flexGrow={1}>
        <Text bold color={palette.text}>
          {title}
        </Text>
        <Text color={palette.muted}>{truncateLine(subtitle, Math.max(20, cols - 6))}</Text>
        <InputField
          label={label}
          value={value}
          onChange={setValue}
          placeholder={placeholder}
          hint="Enter confirms · Esc cancels"
          onSubmit={(nextValue) => {
            const normalized = nextValue.trim();
            if (normalized.length > 0) {
              onSubmit(normalized);
            }
          }}
          onRedraw={clearTextInputScreen}
          focus
        />
      </Box>
      <ShellFooter
        taskLabel="Enter a name and press Return to confirm"
        actions={[
          { key: "enter", label: "confirm", primary: true },
          { key: "esc", label: "cancel", action: "quit" },
        ]}
        mode="minimal"
      />
    </Box>
  );
}

export function openTextInputShell({
  title,
  subtitle,
  initialValue = "",
  placeholder,
  label = "Name",
}: {
  title: string;
  subtitle: string;
  initialValue?: string;
  placeholder?: string;
  label?: string;
}): Promise<string | null> {
  const session = mountRootContent<string | null>({
    kind: "picker",
    renderContent: (finish) => (
      <TextInputShell
        title={title}
        subtitle={subtitle}
        initialValue={initialValue}
        placeholder={placeholder}
        label={label}
        onSubmit={(value) => finish(value)}
        onCancel={() => finish(null)}
      />
    ),
    fallbackValue: null,
  });
  return session.result;
}
