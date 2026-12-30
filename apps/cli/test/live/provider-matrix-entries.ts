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

export const PRODUCTION_PROVIDER_MATRIX: readonly ProviderMatrixEntry[] = [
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
    provider: "cineruv",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "cineruv"],
    playbackCommand: mpvPlayback("cineruv"),
    media: "movie",
    fixture: "Fight Club (1999)",
  },
  {
    provider: "modiplay",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "modiplay"],
    playbackCommand: mpvPlayback("modiplay"),
    media: "movie",
    fixture: "Fight Club (1999)",
  },
  {
    provider: "punkflix",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "punkflix"],
    playbackCommand: mpvPlayback("punkflix"),
    media: "movie",
    fixture: "Dune (2021)",
  },
  {
    provider: "kaizoku-films",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "kaizoku-films"],
    playbackCommand: mpvPlayback("kaizoku-films"),
    media: "movie",
    fixture: "Dune (2021)",
  },
  {
    provider: "imovies",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "imovies"],
    playbackCommand: mpvPlayback("imovies"),
    media: "movie",
    fixture: "Dune (2021)",
  },
  {
    provider: "cyneva",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "cyneva"],
    playbackCommand: mpvPlayback("cyneva"),
    media: "movie",
    fixture: "Dune (2021)",
  },
  {
    provider: "vumeto",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "vumeto"],
    playbackCommand: mpvPlayback("vumeto"),
    media: "movie",
    fixture: "Dune (2021)",
  },
  {
    provider: "hianime",
    command: ["bun", "test/live/hianime-naruto.smoke.ts"],
    playbackCommand: mpvPlayback("hianime"),
    media: "anime",
    fixture: "Naruto E01 sub+dub",
    playbackFixture: "Naruto E01 (one configured audio preference)",
  },
  {
    provider: "miruro",
    command: ["bun", "test/live/miruro-demonslayer.smoke.ts"],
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
  },
  {
    provider: "kickassanime",
    command: ["bun", "test/live/kickassanime-naruto.smoke.ts"],
    playbackCommand: mpvPlayback("kickassanime"),
    media: "anime",
    fixture: "Naruto E01",
  },
  {
    provider: "anilight",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "anilight"],
    playbackCommand: mpvPlayback("anilight"),
    media: "anime",
    fixture: "One Piece E01",
  },
  {
    provider: "kaizoku",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "kaizoku"],
    playbackCommand: mpvPlayback("kaizoku"),
    media: "anime",
    fixture: "One Piece E01",
  },
  {
    provider: "piratexplay",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "piratexplay"],
    playbackCommand: mpvPlayback("piratexplay"),
    media: "anime",
    fixture: "Naruto E01",
  },
  {
    provider: "animelok",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "animelok"],
    playbackCommand: mpvPlayback("animelok"),
    media: "anime",
    fixture: "Naruto E01",
  },
  {
    provider: "animesalt",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "animesalt"],
    playbackCommand: mpvPlayback("animesalt"),
    media: "anime",
    fixture: "Naruto E01",
  },
  {
    provider: "anidap",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "anidap"],
    playbackCommand: mpvPlayback("anidap"),
    media: "anime",
    fixture: "One Piece E01",
  },
  {
    provider: "anizone",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "anizone"],
    playbackCommand: mpvPlayback("anizone"),
    media: "anime",
    fixture: "One Piece E01 (AES-128 HLS, multi-audio + softsubs)",
  },
  {
    provider: "koianime",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "koianime"],
    playbackCommand: mpvPlayback("koianime"),
    media: "anime",
    fixture: "Frieren E01 (dual-audio HLS + ASS/SRT softsubs)",
  },
  {
    provider: "aniclover",
    command: ["bun", "test/live/provider-batch1.smoke.ts", "aniclover"],
    playbackCommand: mpvPlayback("aniclover"),
    media: "anime",
    fixture: "Frieren E01 (HLS, sub+dub, multi-lang VTT + skips)",
  },
  {
    provider: "allanime",
    command: ["bun", "test/live/allanime-demonslayer.smoke.ts"],
    playbackCommand: mpvPlayback("allanime"),
    media: "anime",
    fixture: "Kimetsu no Yaiba E01",
  },
  {
    provider: "youtube",
    command: ["bun", "-e", "await import('./test/live/youtube.smoke.ts')"],
    playbackCommand: mpvPlayback("youtube"),
    media: "youtube",
    fixture: "Me at the zoo (jNQXAC9IVRw)",
  },
];
