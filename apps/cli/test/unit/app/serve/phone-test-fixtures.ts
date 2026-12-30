import type { PhoneAnswersDeps } from "@/app/serve/phone-answers";
import type { PhonePlayback } from "@/app/serve/phone-playback";
import type { PhoneSettings } from "@/app/serve/phone-types";
import type { Provider } from "@/services/providers/Provider";
import type { ListItem, QueueEntry } from "@kunai/storage";
import { isJsonObject, type JsonObject, type ProviderExternalIds } from "@kunai/types";

export function makeStubProvider(
  id: string,
  opts: {
    readonly name?: string;
    readonly isAnimeProvider?: boolean;
    readonly catalogIdentity?: "provider-native" | "anilist" | "tmdb";
  } = {},
): Provider {
  const isAnime = opts.isAnimeProvider ?? false;
  return {
    metadata: {
      id,
      name: opts.name ?? id,
      description: `Stub provider ${id}`,
      isAnimeProvider: isAnime,
      isYoutubeProvider: false,
      providerLane: isAnime ? "anime" : "series",
      catalogIdentity: opts.catalogIdentity,
    },
    canHandle: () => true,
  };
}

export const TEST_PHONE_SETTINGS: PhoneSettings = {
  movieSubtitles: "en",
  seriesSubtitles: "en",
  animeSubtitles: "en",
  movieAudio: "original",
  seriesAudio: "original",
  animeAudio: "original",
  movieQuality: "best",
  seriesQuality: "best",
  animeQuality: "best",
  animeTitlePreference: "english",
  subtitleAddon: false,
  autoNext: true,
  skipIntro: true,
  skipRecap: false,
  skipCredits: false,
  skipFillerEpisodes: false,
  skipRecapEpisodes: false,
};

export function createStubPhoneLibrary(
  overrides: Partial<PhoneAnswersDeps["library"]> = {},
): PhoneAnswersDeps["library"] {
  return {
    home: async () => ({ rows: [] }),
    search: async () => ({ cards: [], failed: false }),
    similar: async () => null,
    title: async () => null,
    episodes: async () => null,
    marks: async () => null,
    around: async () => null,
    known: () => undefined,
    playable: async (known, ref) => ({ title: known.title, episode: { ...ref } }),
    providerFor: () => "demo",
    resumeAt: () => 0,
    ...overrides,
  };
}

export function createStubPhonePlayback(
  overrides: Partial<PhoneAnswersDeps["playback"] & Pick<PhonePlayback, "media">> = {},
): PhoneAnswersDeps["playback"] & Pick<PhonePlayback, "media"> {
  return {
    play: async () => null,
    ready: async () => {},
    elsewhere: () => null,
    media: async () => new Response("no", { status: 404 }),
    subtitle: async () => new Response("no", { status: 404 }),
    progress: () => true,
    asked: () => [],
    skips: async () => [],
    release: () => {},
    ...overrides,
  };
}

export function createStubPhoneShelf(
  overrides: Partial<PhoneAnswersDeps["shelf"]> = {},
): PhoneAnswersDeps["shelf"] {
  return {
    all: async () => ({ saved: [], watched: [] }),
    save: () => {},
    tick: async () => {},
    forget: () => {},
    clearHistory: () => {},
    ...overrides,
  };
}

export function createStubPhoneAnswersDeps(
  overrides: Partial<PhoneAnswersDeps> = {},
): PhoneAnswersDeps {
  return {
    library: createStubPhoneLibrary(),
    playback: createStubPhonePlayback(),
    shelf: createStubPhoneShelf(),
    settings: { read: () => TEST_PHONE_SETTINGS, change: async () => null },
    ...overrides,
  };
}

export async function readJsonObject(response: Response): Promise<JsonObject> {
  const value = await response.json();
  if (!isJsonObject(value)) {
    throw new Error(`Expected JSON object response, got ${String(value)}`);
  }
  return value;
}

export function makeTestListItem(input: {
  readonly id?: string;
  readonly listId?: string;
  readonly titleId: string;
  readonly mediaKind: string;
  readonly contentType?: "movie" | "series";
  readonly title: string;
  readonly season?: number;
  readonly episode?: number;
  readonly externalIds?: ProviderExternalIds;
}): ListItem {
  return {
    id: input.id ?? `item-${input.titleId}`,
    listId: input.listId ?? "watchlist",
    titleId: input.titleId,
    mediaKind: input.mediaKind,
    contentType: input.contentType,
    title: input.title,
    season: input.season,
    episode: input.episode,
    externalIds: input.externalIds,
    addedAt: "2026-12-29T12:00:00Z",
    sortOrder: 0,
  };
}

export function makeTestQueueEntry(input: {
  readonly id: string;
  readonly titleId: string;
  readonly mediaKind: string;
  readonly contentType?: "movie" | "series";
  readonly title: string;
  readonly season?: number;
  readonly episode?: number;
  readonly absoluteEpisode?: number;
  readonly externalIds?: ProviderExternalIds;
}): QueueEntry {
  return {
    id: input.id,
    titleId: input.titleId,
    mediaKind: input.mediaKind,
    contentType: input.contentType,
    title: input.title,
    season: input.season,
    episode: input.episode,
    absoluteEpisode: input.absoluteEpisode,
    externalIds: input.externalIds,
    priority: 0,
    source: "phone",
    addedAt: "2026-12-29T12:00:00Z",
    sessionId: "test-session",
    status: "pending",
  };
}
