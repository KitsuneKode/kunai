import { formatClock } from "@/app-shell/format/clock";
import { formatResumeLabel } from "@/domain/playback/resume-label";

export function renderNowPlaying(
  title: string,
  positionSeconds: number,
  durationSeconds: number,
): string {
  const clock = `${formatClock(positionSeconds)} / ${formatClock(durationSeconds)}`;
  return `${title}  ${clock}  · ${formatResumeLabel(positionSeconds, durationSeconds)}`;
}
