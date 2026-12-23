// An empty list: one line on why, then what to do about it

import { Box, Text } from "ink";
import React from "react";

import { palette } from "../shell-theme";
import type { BrowseNextStep } from "./browse-next-steps";
import { StageActions } from "./stage-parts";

export function StageEmpty({
  title,
  detail,
  steps,
  selected,
  active,
  onRun,
  children,
}: {
  readonly title: string;
  readonly detail?: string;
  readonly steps: readonly BrowseNextStep[];
  readonly selected: number;
  readonly active: boolean;
  readonly onRun: (step: BrowseNextStep) => void;
  readonly children?: React.ReactNode;
}) {
  return (
    <Box flexDirection="column">
      <Text bold color={palette.text}>
        {title}
      </Text>
      {detail ? <Text color={palette.muted}>{detail}</Text> : null}
      {steps.length > 0 ? (
        <Box marginTop={1}>
          <StageActions
            id="browse:next"
            labels={steps.map((step) => step.label)}
            selected={selected}
            active={active}
            onRun={(index) => {
              const step = steps[index];
              if (step) onRun(step);
            }}
          />
        </Box>
      ) : null}
      {children}
    </Box>
  );
}
