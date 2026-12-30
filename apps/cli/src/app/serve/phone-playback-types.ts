import type { PlaybackProfileContextInput } from "@/app/playback/playback-profile-context";
import type { Container } from "@/container";
import type { EpisodeInfo, TitleInfo } from "@/domain/types";
import type { StreamGateway } from "@/infra/player/stream-gateway";
import type { PlaybackTimingAggregator } from "@/infra/timing/PlaybackTimingAggregator";
import type {
  PlaybackResolveInput,
  PlaybackResolveOutput,
} from "@/services/playback/PlaybackResolveService";
import type { PlaybackResolveWorkRequest } from "@/services/playback/PlaybackResolveWorkService";
import type { resolveSubtitlesByTmdbId } from "@/subtitle";
import type { HistoryProgress } from "@kunai/storage";

import type { Pace } from "./first-to-play";
import type { KnownTitle } from "./phone-library";
import type { PhoneAudio } from "./phone-types";

export type PhoneRequest = {
  readonly device: string;
  readonly known: KnownTitle;
  readonly title: TitleInfo;
  readonly episode: EpisodeInfo;
  readonly providerId: string;
  readonly start: number;
  /** The session the browser could not play, so its stream is not offered again. */
  readonly failed?: string;
  /** A pinned source that just timed out before it could start a session. */
  readonly avoid?: string;
  /** The one source to ask, when someone picked it. */
  readonly source?: string;
  /** What an anime should speak this time, whatever the settings say. */
  readonly audio?: PhoneAudio;
  readonly signal: AbortSignal;
};

export type PhoneContainer = Pick<Container, "historyRepository" | "playbackEventRepository"> & {
  readonly config: PlaybackProfileContextInput["config"] &
    Pick<
      Container["config"],
      | "autoNext"
      | "skipCredits"
      | "skipIntro"
      | "skipRecap"
      | "favoriteSources"
      | "getRaw"
      | "quitNearEndThresholdMode"
      | "recoveryMode"
      | "startupPriority"
    > &
    Partial<Pick<Container["config"], "update" | "save">>;
  readonly playbackResolveWork: {
    readonly resolve: (
      input: PlaybackResolveInput,
      request: PlaybackResolveWorkRequest,
    ) => Promise<
      Pick<PlaybackResolveOutput, "stream" | "providerId"> &
        Partial<Pick<PlaybackResolveOutput, "attempts">>
    >;
  };
  readonly catalogIdentityService?: Pick<Container["catalogIdentityService"], "cachedAnime">;
  /** What was found out about each source before, here. */
  readonly providerHealth?: Pick<Container["providerHealth"], "get" | "set"> &
    Partial<Pick<Container["providerHealth"], "delete" | "deleteMany">>;
  readonly endpointHealth?: Partial<Pick<Container["endpointHealth"], "deleteByProvider">>;
  readonly providerRegistry: Pick<Container["providerRegistry"], "getCompatible" | "getMetadata"> &
    Partial<Pick<Container["providerRegistry"], "getAllRegistered" | "setPriority">>;
  readonly diagnosticsService: Pick<Container["diagnosticsService"], "record">;
};

export type PhonePlaybackOptions = {
  readonly openGateway?: () => StreamGateway;
  readonly searchSubtitles?: typeof resolveSubtitlesByTmdbId;
  readonly timing?: Pick<PlaybackTimingAggregator, "resolve">;
  readonly openingLimitMs?: number;
  /**
   * Only when the page runs on the machine Kunai runs on, so both reach the same
   * addresses. Names the sources to ask first: those whose streams a phone's own
   * player usually opens. Every other source comes after them.
   */
  readonly direct?: { readonly first: readonly string[]; readonly get?: typeof fetch };
  readonly race?: Pace;
  readonly onTiming?: (findMs: number, checkMs: number, prepared: boolean) => void;
  /** Told after the history has it, so a watch on the phone reaches AniList and Trakt too. */
  readonly onSaved?: (titleId: string, saved: HistoryProgress) => void;
};
