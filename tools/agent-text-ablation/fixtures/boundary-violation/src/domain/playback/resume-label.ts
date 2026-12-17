import { formatClock } from "@/app-shell/format/clock";

export function formatResumeLabel(positionSeconds: number, durationSeconds: number): string {
  if (positionSeconds <= 0) return "Start";
  if (durationSeconds > 0 && positionSeconds >= durationSeconds * 0.95) return "Watched";
  return `Resume from ${formatClock(positionSeconds)}`;
}
