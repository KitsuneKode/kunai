/**
 * What a phone can open. A phone's own player starts faster, jumps better and
 * works with AirPlay and the lock screen, so a stream it can fetch by itself is
 * worth looking for.
 */
import type { StreamInfo } from "@/domain/types";
import { readBoundedBody } from "@/services/network/bounded-body";

export type BrowserMedia = "hls" | "file";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
/** The start of a playlist names its first pieces, and that is all this looks at. */
const START_BYTES = 64 * 1_024;
/** A site that sends the whole playlist anyway may send this much. */
const PLAYLIST_BYTES = 4 * 1_024 * 1_024;
/** A list of qualities, the list of pieces in one of them, then a piece. */
const MAX_STEPS = 4;

/** What the first bytes and the type say, for the two things a phone browser plays by itself. */
export function browserMedia(contentType: string, head: Uint8Array): BrowserMedia | null {
  const text = new TextDecoder("latin1").decode(head);
  if (
    /mpegurl/i.test(contentType) ||
    text
      .replace(/^\u00ef\u00bb\u00bf/, "")
      .trimStart()
      .startsWith("#EXTM3U")
  )
    return "hls";
  // ISO media (MP4) names itself in its fifth to eighth byte. Matroska, DASH and FLV do not play.
  return text.slice(4, 8) === "ftyp" ? "file" : null;
}

type Get = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Whether the stream opens without the headers Kunai sends for its source, from the
 * playlist down to a piece of video. Many sources send headers their files never ask
 * for, so what they send says little and only trying tells.
 */
export async function opensAlone(
  { url }: Pick<StreamInfo, "url">,
  signal: AbortSignal,
  get: Get = (address, init) => fetch(address, init),
): Promise<BrowserMedia | null> {
  let address = url;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    // A page may not open plain http, and says nothing when it is asked to.
    if (!address.startsWith("https://")) return null;
    const answer = await get(address, {
      headers: { "user-agent": IPHONE, range: `bytes=0-${START_BYTES - 1}` },
      signal,
    });
    if (!answer.ok || !answer.body) return null;
    const type = answer.headers.get("content-type") ?? "";
    if (step > 0 && !/m3u8|mpegurl/i.test(address + type)) return "hls";
    const bytes = await readBoundedBody(answer.body, PLAYLIST_BYTES, signal);
    const kind = bytes && browserMedia(type, bytes);
    if (!bytes || !kind) return null;
    // An iPhone jumps around in a file, and refuses one that only comes whole.
    if (kind === "file") return answer.status === 206 ? "file" : null;
    const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
    const next = lines.find((line) => line.trim() && !line.startsWith("#"));
    if (!next) return null;
    address = new URL(next.trim(), answer.url || address).href;
  }
  return null;
}
