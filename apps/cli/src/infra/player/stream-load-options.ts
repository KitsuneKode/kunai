import type { StreamInfo } from "@/domain/types";

/**
 * What decides how mpv opens a stream, the same for a new window and one
 * already open. mpv returns to the options it was launched with after each
 * file, so in a window `launchedWith` sound only, a video asks for its picture.
 */
export const streamLoadOptions = (stream: StreamInfo, launchedWith?: StreamInfo) => ({
  requiresYtdl: stream.requiresYtdl,
  ytdlFormat: stream.ytdlFormat,
  ytdlRawOptions: stream.ytdlRawOptions,
  isLive: stream.isLive,
  audioOnly: stream.audioOnly || (launchedWith?.audioOnly ? false : undefined),
  audioUrl: stream.audioUrl,
});
