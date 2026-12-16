/**
 * Live matrix rows for every production `providerId`.
 *
 * Keep in sync with `test:live:providers` in package.json — enforced by
 * `provider-matrix-roster.test.ts`.
 */
export type ProviderMatrixEntry = {
  readonly provider: string;
  readonly command: readonly string[];
  readonly media: string;
  readonly fixture: string;
  readonly playbackCommand?: readonly string[];
};

/** Providers with an mpv decode fixture in `mpv-playback.smoke.ts`. */
function playback(provider: string): readonly string[] {
  return ["bun", "test/live/mpv-playback.smoke.ts", provider];
}

export const PRODUCTION_PROVIDER_MATRIX: readonly ProviderMatrixEntry[] = [
  {
    provider: "videasy",
    command: ["bun", "test/live/videasy-bloodhounds.smoke.ts"],
    playbackCommand: playback("videasy"),
    media: "series",
    fixture: "Dutton Ranch S01E01 (Neon Phase A)",
  },
  {
    provider: "rivestream",
    command: ["bun", "-e", "await import('./test/live/rivestream-breakingbad.smoke.ts')"],
    playbackCommand: playback("rivestream"),
    media: "series",
    fixture: "Breaking Bad S01E01",
  },
  {
    provider: "vidlink",
    command: ["bun", "test/live/vidlink-inception.smoke.ts"],
    playbackCommand: playback("vidlink"),
    media: "movie",
    fixture: "Inception (DASH + playlist cookie)",
  },
  {
    provider: "vidrock",
    command: ["bun", "test/live/vidrock-inception.smoke.ts"],
    playbackCommand: playback("vidrock"),
    media: "movie",
    fixture: "Fight Club (Chrome UA + Referer/Origin)",
  },
  {
    provider: "moanatv",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "moanatv"],
    media: "movie",
    fixture: "Fight Club (TMDB 550, 4K HDR10/multi-audio)",
  },
  {
    provider: "movy",
    command: ["bun", "test/live/movy-inception.smoke.ts"],
    playbackCommand: playback("movy"),
    media: "movie",
    fixture: "Fight Club (Inception-style movie probe)",
  },
  {
    provider: "vidbolt",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "vidbolt"],
    media: "movie",
    fixture: "Fight Club (TMDB 550)",
  },
  {
    provider: "filesun",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "filesun"],
    media: "movie",
    fixture: "Fight Club (TMDB 550, year 1999)",
  },
  {
    provider: "hianime",
    command: ["bun", "test/live/hianime-naruto.smoke.ts"],
    media: "anime",
    fixture: "Naruto (default anime lane probe)",
  },
  {
    provider: "miruro",
    command: ["bun", "test/live/miruro-demonslayer.smoke.ts"],
    media: "anime",
    fixture: "One Piece E1159",
  },
  {
    provider: "animegg",
    command: ["bun", "test/live/animegg-naruto.smoke.ts"],
    media: "anime",
    fixture: "Naruto",
  },
  {
    provider: "kickassanime",
    command: ["bun", "test/live/kickassanime-naruto.smoke.ts"],
    media: "anime",
    fixture: "Naruto",
  },
  {
    provider: "anilight",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "anilight"],
    media: "anime",
    fixture: "One Piece (AniList 21)",
  },
  {
    provider: "anidap",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "anidap"],
    media: "anime",
    fixture: "One Piece (AniList 21)",
  },
  {
    provider: "animeonsen",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "animeonsen"],
    media: "anime",
    fixture: "Frieren (MAL 52991, DASH + ASS softsubs)",
  },
  {
    provider: "animeparadise",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "animeparadise"],
    media: "anime",
    fixture: "One Piece (AniList 21)",
  },
  {
    provider: "allanime",
    command: ["bun", "test/live/allanime-demonslayer.smoke.ts"],
    media: "anime",
    fixture: "Kimetsu no Yaiba S01E01",
  },
  {
    provider: "youtube",
    command: ["bun", "-e", "await import('./test/live/youtube.smoke.ts')"],
    playbackCommand: playback("youtube"),
    media: "youtube",
    fixture: "Me at the zoo (jNQXAC9IVRw)",
  },
];
