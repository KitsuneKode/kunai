import type {
  ProviderArtworkInfo,
  ProviderEpisodeIdentity,
  ProviderExternalIds,
  ProviderReleaseInfo,
} from "./index";

/** An episode that does not move the story on. Left out when it does, or when nobody knows. */
export type EpisodeMark = "filler" | "recap";

export interface ProviderEpisodeOption {
  readonly index: number;
  /**
   * The show's own number for this episode, when it is not `index`: a source
   * that lists a special between two episodes counts on from there. It can be a
   * fraction (1061.5).
   */
  readonly number?: number;
  readonly label: string;
  readonly providerEpisodeIdentity?: ProviderEpisodeIdentity;
  /** Canonical episode title when the provider catalog supplies one (separate from display label). */
  readonly name?: string;
  readonly mark?: EpisodeMark;
  readonly detail?: string;
  readonly totalEpisodeCount?: number;
  readonly externalIds?: ProviderExternalIds;
  readonly release?: ProviderReleaseInfo;
  readonly artwork?: ProviderArtworkInfo;
}
