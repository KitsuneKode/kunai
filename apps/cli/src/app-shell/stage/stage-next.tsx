// Up next: what starts by itself in a few seconds, and how to stop it

import type { AutoNextNotice } from "@/domain/playback/auto-next-notice";
import { Box, Text } from "ink";
import React from "react";

import { skippedKeyHint } from "../episode-notes";
import { truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { splitEpisodeLabel } from "./playback-facts";
import { StageArt, stageArtBeside } from "./stage-art";
import { StageHead, stageHeadroom } from "./stage-head";
import { PRESS, StageBar, StageButton, StageKeyRow } from "./stage-parts";

export function StageNext({
  notice,
  title,
  width,
  rows,
  art,
}: {
  readonly notice: AutoNextNotice;
  readonly title: string;
  readonly width: number;
  readonly rows: number;
  /** The wide picture, when it is not already behind the words. */
  readonly art?: string;
}) {
  const { number, name } = splitEpisodeLabel(notice.label);
  const { secondsLeft, secondsTotal, answer } = notice;
  const waiting = secondsLeft > 0 && !answer;
  const lead = number && name ? number : "Starts";
  const headroom = stageHeadroom(rows, 0.2);
  const { textWidth, ...picture } = stageArtBeside(art, width, rows - headroom);
  return (
    <Box
      width={width}
      flexGrow={1}
      paddingTop={headroom}
      justifyContent="space-between"
      overflow="hidden"
    >
      <Box flexDirection="column" width={textWidth}>
        <StageHead
          above={notice.kind === "episode" ? title : "Up next"}
          title={name ?? number ?? notice.label}
          width={textWidth}
          size={3}
        />
        <Text bold color={palette.text}>
          {answer === "stop" ? "Stopped" : waiting ? `${lead} in ${secondsLeft} s` : "Starting"}
        </Text>
        <StageBar
          share={waiting ? 1 - secondsLeft / Math.max(1, secondsTotal) : 1}
          width={Math.min(34, textWidth)}
        />
        {notice.skipped ? (
          <Text color={palette.muted}>
            {truncateLine(
              waiting
                ? `${notice.skipped.note}. ${skippedKeyHint(notice.skipped)}.`
                : answer === "skipped"
                  ? `Playing ${notice.skipped.firstLabel} instead`
                  : notice.skipped.note,
              textWidth,
            )}
          </Text>
        ) : null}
        {waiting ? (
          <Box marginTop={1} columnGap={3}>
            <StageButton label="Play now" />
            <StageKeyRow keys={[{ key: "Esc", label: "stop", press: PRESS.escape }]} width={12} />
          </Box>
        ) : null}
      </Box>
      <StageArt {...picture} />
    </Box>
  );
}
