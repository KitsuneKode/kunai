import type { SkippedByNext } from "@/domain/session/episode-navigation";

/** A countdown to something that starts by itself, while it can still be stopped. */
export interface AutoNextNotice {
  /** "S01 E06 — Name", or the title of whatever the queue or a recommendation holds. */
  readonly label: string;
  readonly kind: "episode" | "queue" | "recommendation";
  readonly secondsLeft: number;
  readonly secondsTotal: number;
  /** The episodes this one is reached past, because of the skip settings. */
  readonly skipped?: SkippedByNext;
  /**
   * What the viewer pressed. The countdown reads it on its next second.
   * "skipped" plays the first skipped episode instead.
   */
  readonly answer?: "start" | "stop" | "skipped";
}
