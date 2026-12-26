import { spawnYtDlpWithTimeout, type YtDlpSpawn } from "./spawn-ytdlp";
import { YOUTUBE_YTDLP_RETRY_SLEEP_EXPR, ytdlCliArgsFromMpvRawOptions } from "./ytdl-options";

const TIMEOUT_MS = 30_000;

/** Where a video really is. YouTube keeps picture and sound at two addresses above 360p. */
export type YoutubeMediaAddresses = {
  readonly url: string;
  readonly audioUrl?: string;
};

/**
 * Ask yt-dlp where a video is, for a player that cannot ask by itself. Null when
 * yt-dlp is missing or refuses, or when the answer is not one or two web addresses.
 */
export async function findYoutubeMediaAddresses(input: {
  readonly watchUrl: string;
  readonly format?: string;
  /** The options Kunai would hand mpv, so both players ask YouTube the same way. */
  readonly mpvRawOptions?: string;
  readonly signal?: AbortSignal;
  readonly spawn?: YtDlpSpawn;
}): Promise<YoutubeMediaAddresses | null> {
  try {
    const result = await spawnYtDlpWithTimeout({
      args: [
        "--ignore-config",
        "--get-url",
        "--no-playlist",
        "--no-warnings",
        "--retry-sleep",
        YOUTUBE_YTDLP_RETRY_SLEEP_EXPR,
        ...(input.format ? ["--format", input.format] : []),
        ...ytdlCliArgsFromMpvRawOptions(input.mpvRawOptions),
        "--",
        input.watchUrl,
      ],
      signal: input.signal,
      timeoutMs: TIMEOUT_MS,
      spawn: input.spawn,
    });
    if (result.exitCode !== 0) return null;
    const lines = result.stdout.split("\n").filter((line) => line.trim().length > 0);
    const [url, audioUrl] = lines.map((line) => line.trim());
    if (!url || lines.length > 2 || !lines.every((line) => line.trim().startsWith("https://"))) {
      return null;
    }
    return audioUrl ? { url, audioUrl } : { url };
  } catch {
    return null;
  }
}
