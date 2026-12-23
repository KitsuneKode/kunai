import type { MediaItemIdentity } from "@/domain/media/media-item-identity";
import { sanitizeProviderHints } from "@/domain/media/media-item-identity";
import { normalizeMediaKind } from "@/domain/media/media-presentation";
import type { ContentType } from "@/domain/types";
import type { ProviderExternalIds } from "@kunai/types";

export type NotificationSignal =
  | {
      readonly type: "new-playable-episode";
      readonly titleId: string;
      readonly mediaKind: string;
      readonly title: string;
      readonly season?: number;
      readonly episode?: number;
      readonly absoluteEpisode?: number;
      readonly contentType?: ContentType;
      readonly sourceId?: string;
      readonly externalIds?: ProviderExternalIds;
      readonly providerId: string;
      readonly catalogSource?: string;
      readonly availableAt: string;
      readonly streamUrl?: string;
      /** The first of several that came out together. */
      readonly firstNewEpisode?: number;
    }
  | {
      readonly type: "new-season";
      readonly titleId: string;
      readonly mediaKind: string;
      readonly title: string;
      /** Absent when the catalog lists the next season as a title of its own. */
      readonly season?: number;
      readonly episode?: undefined;
      readonly absoluteEpisode?: undefined;
      readonly contentType?: ContentType;
      readonly sourceId?: string;
      readonly externalIds?: ProviderExternalIds;
      readonly providerId: string;
      /** The title it follows on from. Muting that one silences this too. */
      readonly followsTitleId?: string;
    }
  | {
      readonly type: "download-complete";
      readonly titleId: string;
      readonly mediaKind: string;
      readonly title: string;
      readonly season?: number;
      readonly episode?: number;
      readonly absoluteEpisode?: number;
      readonly contentType?: ContentType;
      readonly sourceId?: string;
      readonly externalIds?: ProviderExternalIds;
    }
  | {
      readonly type: "download-failed";
      /** The failed job: Retry requeues exactly this one, with its own settings. */
      readonly downloadJobId?: string;
      readonly titleId: string;
      readonly mediaKind: string;
      readonly title: string;
      readonly season?: number;
      readonly episode?: number;
      readonly absoluteEpisode?: number;
      readonly contentType?: ContentType;
      readonly sourceId?: string;
      readonly externalIds?: ProviderExternalIds;
      readonly error: string;
    }
  | {
      readonly type: "app-update";
      readonly currentVersion: string;
      readonly latestVersion: string;
      /**
       * The new binary is already installed on disk and only a restart is left.
       * Without this the notice told the user to install a version they already
       * had, and offered an update action with nothing to do.
       */
      readonly pendingRestart?: boolean;
    }
  | {
      readonly type: "provider-health";
      readonly providerId: string;
      readonly suggestedProviderId?: string;
    }
  | {
      readonly type: "provider-manifest-updated";
      readonly revision: number;
      readonly updatedProviders?: readonly string[];
    };

export interface DerivedNotification {
  readonly dedupKey: string;
  readonly kind:
    | "new-episode"
    | "download-complete"
    | "download-failed"
    | "app-update"
    | "app-restart-required"
    | "provider-health"
    | "provider-manifest-updated";
  readonly title: string;
  readonly body: string;
  readonly item?: MediaItemIdentity;
  /** Stored beside the item so a download-failed Retry can requeue its exact job. */
  readonly downloadJobId?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Gates which derived notification kinds are produced. Omitted/undefined fields
 * default to enabled, so callers that do not pass flags keep the full set.
 */
export interface NotificationDerivationFlags {
  readonly newEpisodeProjection?: boolean;
}

export interface DeriveNotificationsInput {
  readonly signals: readonly NotificationSignal[];
  readonly mutedTitleIds: ReadonlySet<string>;
  readonly now: string;
  readonly flags?: NotificationDerivationFlags;
}

type EpisodeNumbers = {
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
};

/** "S2 E4", "E13" when the source counts straight through, "" when it is one film. */
export function noticePart({ season, episode, absoluteEpisode }: EpisodeNumbers): string {
  const number = episode ?? absoluteEpisode;
  if (number === undefined) return "";
  return season === undefined ? `E${number}` : `S${season} E${number}`;
}

/**
 * One key per thing that happened. Where it plays is not part of it: changing
 * your source must not announce the same episode a second time.
 */
export function noticeKey(
  kind: "new-playable-episode" | "download-complete" | "download-failed",
  titleId: string,
  { season, episode, absoluteEpisode }: EpisodeNumbers,
): string {
  return [kind, titleId, season ?? "-", episode ?? absoluteEpisode ?? "-"].join(":");
}

type TitleSignal = Extract<NotificationSignal, { readonly titleId: string }>;
type NewEpisodeSignal = Extract<NotificationSignal, { readonly type: "new-playable-episode" }>;

/** "S2 E4 is out", "S2 E3 and E4 are out", "S2 E3 to E8 are out". */
function newEpisodesText(signal: NewEpisodeSignal): string {
  const last = signal.episode ?? signal.absoluteEpisode;
  const first = signal.firstNewEpisode ?? last;
  if (last === undefined || first === undefined) return "A new episode is out";
  if (first >= last) return `${noticePart(signal)} is out`;
  const from = noticePart({ season: signal.season, episode: first });
  return `${from} ${last - first === 1 ? "and" : "to"} E${last} are out`;
}

type NoticeItem = Omit<TitleSignal, "type" | keyof EpisodeNumbers> & EpisodeNumbers;

function mediaItemOf(signal: NoticeItem, providerIds: readonly string[]): MediaItemIdentity {
  return {
    mediaKind: normalizeMediaKind(signal.mediaKind),
    contentType: signal.contentType,
    sourceId: signal.sourceId,
    titleId: signal.titleId,
    title: signal.title,
    season: signal.season,
    episode: signal.episode,
    absoluteEpisode: signal.absoluteEpisode,
    providerHints: sanitizeProviderHints(providerIds.map((providerId) => ({ providerId }))),
    externalIds: signal.externalIds,
  };
}

export function deriveNotifications(
  input: DeriveNotificationsInput,
): readonly DerivedNotification[] {
  return input.signals.flatMap((signal) => {
    const notice = deriveNotice(signal, input);
    return notice ? [{ ...notice, createdAt: input.now, updatedAt: input.now }] : [];
  });
}

function deriveNotice(
  signal: NotificationSignal,
  input: DeriveNotificationsInput,
): Omit<DerivedNotification, "createdAt" | "updatedAt"> | null {
  switch (signal.type) {
    case "new-playable-episode":
      if (input.flags?.newEpisodeProjection === false) return null;
      if (input.mutedTitleIds.has(signal.titleId)) return null;
      return {
        dedupKey: noticeKey(signal.type, signal.titleId, signal),
        kind: "new-episode",
        title: signal.title,
        body: newEpisodesText(signal),
        // The newest one: the notice stands until that is watched.
        item: mediaItemOf(signal, [signal.providerId]),
      };
    case "new-season":
      if (input.flags?.newEpisodeProjection === false) return null;
      if (input.mutedTitleIds.has(signal.titleId)) return null;
      if (signal.followsTitleId && input.mutedTitleIds.has(signal.followsTitleId)) return null;
      return {
        dedupKey: `new-season:${signal.titleId}:${signal.season ?? "-"}`,
        kind: "new-episode",
        title: signal.title,
        body: signal.season ? `Season ${signal.season} is out` : "The next season is out",
        item: mediaItemOf(
          signal.season ? { ...signal, episode: 1 } : { ...signal, absoluteEpisode: 1 },
          [signal.providerId],
        ),
      };
    case "download-complete":
      return {
        dedupKey: noticeKey(signal.type, signal.titleId, signal),
        kind: "download-complete",
        title: signal.title,
        body: `${noticePart(signal)} is downloaded`.trim().replace(/^is/, "It is"),
        item: mediaItemOf(signal, []),
      };
    case "download-failed":
      return {
        dedupKey: noticeKey(signal.type, signal.titleId, signal),
        kind: "download-failed",
        downloadJobId: signal.downloadJobId,
        title: signal.title,
        body: `${noticePart(signal)} did not download`.trim().replace(/^did/, "It did"),
        item: mediaItemOf(signal, []),
      };
    case "app-update":
      // Installed already is a different state from available: nothing is left
      // but a restart, so it has its own key and never offers the update again.
      return signal.pendingRestart
        ? {
            dedupKey: `app-restart-required:${signal.latestVersion}`,
            kind: "app-restart-required",
            title: `Kunai ${signal.latestVersion} is ready`,
            body: "It starts the next time you open Kunai",
          }
        : {
            dedupKey: `app-update:${signal.latestVersion}`,
            kind: "app-update",
            title: `Kunai ${signal.latestVersion} is out`,
            body: `You have ${signal.currentVersion}`,
          };
    case "provider-health":
      return {
        // The signal only exists while the source is down, so a stable key
        // refreshes the same row rather than stacking one per launch.
        dedupKey: `provider-health:${signal.providerId}`,
        kind: "provider-health",
        title: `${signal.providerId} is not answering`,
        body: signal.suggestedProviderId
          ? `It is your default source. ${signal.suggestedProviderId} works right now`
          : "It is your default source. Pick another in settings",
      };
    case "provider-manifest-updated": {
      const changed = signal.updatedProviders?.filter(Boolean) ?? [];
      return {
        dedupKey: `provider-manifest-updated:${signal.revision}`,
        kind: "provider-manifest-updated",
        title: "Sources updated",
        body: `${changed.length > 0 ? changed.join(", ") : "Newer fixes"}. To undo: kunai providers rollback`,
      };
    }
  }
}
