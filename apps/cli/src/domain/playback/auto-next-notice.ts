/** A countdown to something that starts by itself, while it can still be stopped. */
export interface AutoNextNotice {
  /** "S01 E06 — Name", or the title of whatever the queue or a recommendation holds. */
  readonly label: string;
  readonly kind: "episode" | "queue" | "recommendation";
  readonly secondsLeft: number;
  readonly secondsTotal: number;
  /** What the viewer pressed. The countdown reads it on its next second. */
  readonly answer?: "start" | "stop";
}
