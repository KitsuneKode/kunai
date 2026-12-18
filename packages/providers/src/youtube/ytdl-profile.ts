import { buildYtdlFormatSelector, defaultYtdlPlaybackFormat } from "./yt-dlp-metadata";
import {
  buildYoutubeMpvScriptOpts,
  buildYoutubeMpvYtdlRawOptions,
  buildYoutubeYtdlCliArgs,
  joinMpvYtdlRawOptions,
  type YoutubeYtdlOptionsInput,
} from "./ytdl-options";

export type YoutubeYtdlProfileInput = YoutubeYtdlOptionsInput & {
  readonly qualityLabel?: string;
  readonly audioLanguage?: string;
  readonly forDownload?: boolean;
};

export type YoutubeYtdlProfile = {
  readonly cliArgs: readonly string[];
  readonly formatSelector: string;
  readonly mpvFormat: string;
  readonly mpvRawOptions?: string;
  readonly mpvScriptOpts: string;
};

export function buildYoutubeYtdlProfile(input: YoutubeYtdlProfileInput): YoutubeYtdlProfile {
  const formatSelector = input.isLive
    ? defaultYtdlPlaybackFormat(input.audioLanguage)
    : buildYtdlFormatSelector(input.qualityLabel ?? "1080p", input.audioLanguage);
  const cliArgs = [...buildYoutubeYtdlCliArgs(input)];
  if (input.forDownload) {
    cliArgs.push(
      "--merge-output-format",
      "mp4",
      "--no-write-subs",
      "--no-write-auto-subs",
      "--no-embed-subs",
    );
  }
  return {
    cliArgs,
    formatSelector,
    mpvFormat: formatSelector,
    mpvRawOptions: joinMpvYtdlRawOptions(buildYoutubeMpvYtdlRawOptions(input)),
    mpvScriptOpts: buildYoutubeMpvScriptOpts(),
  };
}
