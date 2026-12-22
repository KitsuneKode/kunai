import { Box, Text } from "ink";

import type { BrowseIdleReturnLoopModel } from "./browse-idle-actions";
import { selectionPrefix } from "./plain-mode";
import { palette } from "./shell-theme";

export function BrowseIdleRows({
  model,
  innerWidth,
  plain,
}: {
  readonly model: BrowseIdleReturnLoopModel;
  readonly innerWidth: number;
  readonly plain: boolean;
}) {
  return (
    <Box flexDirection="column" marginTop={1} gap={0}>
      <Text color={palette.dim} bold>
        {model.heading}
      </Text>
      {model.rows.map((row) => {
        const rowBg = row.focused && !plain ? palette.accentFill : undefined;
        const prefix = plain ? selectionPrefix(row.focused, true) : row.focused ? "▌ " : "  ";
        return (
          <Box key={row.id} flexDirection="row" width={innerWidth} backgroundColor={rowBg}>
            <Box flexShrink={0}>
              <Text color={row.focused ? palette.accent : palette.dim}>{prefix}</Text>
              {plain ? null : (
                <>
                  <Text color={row.glyphColor}>{row.glyph}</Text>
                  <Text> </Text>
                </>
              )}
            </Box>
            <Box flexGrow={1} flexShrink={1}>
              <Text color={row.focused ? palette.text : palette.muted}>
                <Text color={row.focused ? palette.text : palette.textDim} bold={row.focused}>
                  {row.title}
                </Text>
                {row.meta ? <Text color={palette.dim}>{`  ${row.meta}`}</Text> : null}
                {row.hint ? (
                  <Text color={row.focused ? palette.accent : palette.dim}>
                    {plain ? ` (${row.hint})` : ` · ${row.hint}`}
                  </Text>
                ) : null}
              </Text>
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
