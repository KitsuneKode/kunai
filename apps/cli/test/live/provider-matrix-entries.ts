export type ProviderMatrixEntry = {
  readonly provider: string;
  readonly command: readonly string[];
  readonly media: "movie" | "series" | "anime" | "youtube";
  readonly fixture: string;
  readonly playbackCommand: readonly string[];
  readonly playbackFixture?: string;
};

const mpvPlayback = (provider: string): readonly string[] => [
  "bun",
  "test/live/mpv-playback.smoke.ts",
  provider,
];

export const PROVIDER_MATRIX_ENTRIES: readonly ProviderMatrixEntry[] = [
  {
    provider: "rivestream",
    command: ["bun", "-e", "await import('./test/live/rivestream-breakingbad.smoke.ts')"],
    playbackCommand: mpvPlayback("rivestream"),
    media: "series",
    fixture: "Breaking Bad S01E01",
  },
  {
    provider: "vidlink",
    command: ["bun", "test/live/vidlink-inception.smoke.ts"],
    playbackCommand: mpvPlayback("vidlink"),
    media: "movie",
    fixture: "Inception (DASH + playlist cookie)",
  },
  {
    provider: "vidrock",
    command: ["bun", "test/live/vidrock-inception.smoke.ts"],
    playbackCommand: mpvPlayback("vidrock"),
    media: "movie",
    fixture: "Inception (TLS-gated lanes)",
    playbackFixture: "Fight Club (TLS-gated lanes)",
  },
  {
    provider: "movy",
    command: ["bun", "test/live/movy-inception.smoke.ts"],
    playbackCommand: mpvPlayback("movy"),
    media: "movie",
    fixture: "Inception (XOR-decrypted sources)",
    playbackFixture: "Fight Club (XOR-decrypted sources)",
  },
  {
    provider: "vidbolt",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "vidbolt"],
    playbackCommand: mpvPlayback("vidbolt"),
    media: "movie",
    fixture: "Fight Club",
  },
  {
    provider: "filesun",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "filesun"],
    playbackCommand: mpvPlayback("filesun"),
    media: "movie",
    fixture: "Fight Club (1999)",
  },
  {
    provider: "hianime",
    command: ["bun", "test/live/hianime-naruto.smoke.ts"],
    playbackCommand: mpvPlayback("hianime"),
    media: "anime",
    fixture: "Naruto E01 sub+dub",
    playbackFixture: "Naruto E02 sub+dub",
  },
  {
    provider: "miruro",
    command: ["bun", "-e", "await import('./test/live/miruro-demonslayer.smoke.ts')"],
    playbackCommand: mpvPlayback("miruro"),
    media: "anime",
    fixture: "One Piece E1159",
  },
  {
    provider: "animegg",
    command: ["bun", "test/live/animegg-naruto.smoke.ts"],
    playbackCommand: mpvPlayback("animegg"),
    media: "anime",
    fixture: "Naruto E01",
    playbackFixture: "Naruto E02",
  },
  {
    provider: "kickassanime",
    command: ["bun", "test/live/kickassanime-naruto.smoke.ts"],
    playbackCommand: mpvPlayback("kickassanime"),
    media: "anime",
    fixture: "Naruto E01",
    playbackFixture: "Naruto E02",
  },
  {
    provider: "anilight",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "anilight"],
    playbackCommand: mpvPlayback("anilight"),
    media: "anime",
    fixture: "One Piece E01",
    playbackFixture: "One Piece E02",
  },
  {
    provider: "anidap",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "anidap"],
    playbackCommand: mpvPlayback("anidap"),
    media: "anime",
    fixture: "One Piece E01",
    playbackFixture: "One Piece E02",
  },
  {
    provider: "animeparadise",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "animeparadise"],
    playbackCommand: mpvPlayback("animeparadise"),
    media: "anime",
    fixture: "Frieren: Beyond Journey’s End E01",
    playbackFixture: "Frieren: Beyond Journey’s End E02",
  },
  {
    provider: "allanime",
    command: ["bun", "-e", "await import('./test/live/allanime-demonslayer.smoke.ts')"],
    playbackCommand: mpvPlayback("allanime"),
    media: "anime",
    fixture: "Kimetsu no Yaiba E01",
    playbackFixture: "Kimetsu no Yaiba E02",
  },
  {
    provider: "youtube",
    command: ["bun", "-e", "await import('./test/live/youtube.smoke.ts')"],
    playbackCommand: mpvPlayback("youtube"),
    media: "youtube",
    fixture: "Me at the zoo (jNQXAC9IVRw)",
  },
];
