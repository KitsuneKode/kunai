// Up next: what starts by itself in a few seconds, and how to stop it

import type { AutoNextNotice } from "@/domain/playback/auto-next-notice";
import { Box, Text } from "ink";
import React from "react";

import { palette } from "../shell-theme";
import { splitEpisodeLabel } from "./playback-facts";
import { StageHead, stageHeadroom } from "./stage-head";
import { PRESS, StageBar, StageButton, StageKeyRow } from "./stage-parts";

export function StageNext({
  notice,
  title,
  width,
  rows,
}: {
  readonly notice: AutoNextNotice;
  readonly title: string;
  readonly width: number;
  readonly rows: number;
}) {
  const { number, name } = splitEpisodeLabel(notice.label);
  const { secondsLeft, secondsTotal, answer } = notice;
  const waiting = secondsLeft > 0 && !answer;
  const lead = number && name ? number : "Starts";
  return (
    <Box flexDirection="column" flexGrow={1} paddingTop={stageHeadroom(rows, 0.2)}>
      <StageHead
        above={notice.kind === "episode" ? title : "Up next"}
        title={name ?? number ?? notice.label}
        width={width}
        size={3}
      />
      <Text bold color={palette.text}>
        {answer === "stop" ? "Stopped" : waiting ? `${lead} in ${secondsLeft} s` : "Starting"}
      </Text>
      <StageBar
        share={waiting ? 1 - secondsLeft / Math.max(1, secondsTotal) : 1}
        width={Math.min(34, width)}
      />
      {waiting ? (
        <Box marginTop={1} columnGap={3}>
          <StageButton label="Play now" />
          <StageKeyRow keys={[{ key: "Esc", label: "stop", press: PRESS.escape }]} width={12} />
        </Box>
      ) : null}
    </Box>
  );
}
