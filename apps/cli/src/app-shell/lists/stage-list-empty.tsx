// A list with nothing in it: what will be here, and the one way to get it here

import { Box, Text } from "ink";
import React from "react";

import { palette } from "../shell-theme";
import { StageNote } from "../stage/stage-screen";
import { StageTitle } from "../stage/stage-title";

export type ListEmptyState = {
  readonly title: string;
  readonly line?: string;
  readonly failed?: boolean;
};

export function ListEmpty({
  state,
  width,
  roomy,
}: {
  readonly state: ListEmptyState;
  readonly width: number;
  readonly roomy: boolean;
}) {
  return (
    <Box flexDirection="column" marginTop={roomy ? 2 : 0}>
      <StageTitle title={state.title} width={width} size={2} />
      {state.line ? (
        state.failed ? (
          <Text color={palette.dangerText}>{state.line}</Text>
        ) : (
          <StageNote text={state.line} width={Math.min(64, width)} />
        )
      ) : null}
    </Box>
  );
}
