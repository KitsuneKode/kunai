import type { StreamInfo } from "@/domain/types";

/** What decides how mpv opens a stream, the same for a new window and one already open. */
export const streamLoadOptions = (stream: StreamInfo) => ({
  requiresYtdl: stream.requiresYtdl,
  ytdlFormat: stream.ytdlFormat,
  ytdlRawOptions: stream.ytdlRawOptions,
  isLive: stream.isLive,
  audioOnly: stream.audioOnly,
  audioUrl: stream.audioUrl,
});
