// The one page that has to be exactly true
//
// Rules in `.docs/analytics-privacy-contract.md`. Neither answer is selected or
// recommended, and Enter does nothing. Only a typed `y` counts the install: a
// click cannot, and leaving is the same as no. The lines shown are the message
// itself, passed in from `describePayload()`, so this page cannot drift from
// what is sent. Nothing on it moves.

import type { AnalyticsPayload } from "@/services/analytics/usage-analytics-service";
import { Box, Text, useInput } from "ink";
import React from "react";

import { palette } from "../shell-theme";
import { PRESS } from "./stage-parts";
import { noteLines, StageNote, StageScreen } from "./stage-screen";

const INTRO = "At most one message a day. This is all of it:";
const NEVER = "Never titles, searches, sources or your IP address.";
const LATER = "The id changes every month. You can change your answer in /settings.";

function Answer({ letter, words }: { readonly letter: string; readonly words: string }) {
  return (
    <Text color={palette.text}>
      <Text bold color={palette.accent}>
        {letter}
      </Text>
      {`  ${words}`}
    </Text>
  );
}

export function CountInstall({
  payload,
  onAnswer,
}: {
  readonly payload: AnalyticsPayload;
  readonly onAnswer: (answer: "enabled" | "disabled") => void;
}) {
  useInput((input, key) => {
    if (key.ctrl || key.meta) return;
    if (key.escape || input === "n") onAnswer("disabled");
    else if (input === "y") onAnswer("enabled");
  });
  const fields = Object.entries(payload);
  const nameWidth = Math.max(...fields.map(([name]) => name.length)) + 3;

  return (
    <StageScreen
      title="Count this install?"
      // The answers, and a row between them and the fine print.
      lines={(width) =>
        fields.length +
        3 +
        [INTRO, NEVER, LATER].reduce((sum, text) => sum + noteLines(text, width).length, 0)
      }
      keys={[{ key: "Esc", label: "same as no", press: PRESS.escape }]}
    >
      {({ width, roomy, tight }) => (
        <>
          <StageNote text={INTRO} width={width} />
          <Box flexDirection="column" flexShrink={0} marginY={roomy ? 1 : 0}>
            {fields.map(([name, value]) => (
              <Text key={name} color={palette.text} wrap="truncate">
                {name.padEnd(nameWidth)}
                {String(value)}
              </Text>
            ))}
          </Box>
          <StageNote text={NEVER} width={width} />
          <StageNote text={LATER} width={width} />
          <Box flexDirection="column" flexShrink={0} marginTop={tight ? 0 : 1}>
            <Answer letter="y" words="Yes, count me" />
            <Answer letter="n" words="No, send nothing" />
          </Box>
        </>
      )}
    </StageScreen>
  );
}
