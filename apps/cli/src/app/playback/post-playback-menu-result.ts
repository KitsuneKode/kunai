import type { PlaybackOutcome } from "@/app/playback/playback-outcome";
import type { PhaseResult } from "@/app/session/Phase";

export type PostPlaybackMenuResult =
  | { readonly kind: "restart" }
  | { readonly kind: "exit"; readonly result: PhaseResult<PlaybackOutcome> }
  | {
      readonly kind: "playlist-advance";
      readonly value: Extract<PlaybackOutcome, { type: "playlist-advance" }>;
    };
