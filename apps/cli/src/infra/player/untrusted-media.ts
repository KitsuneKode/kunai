// What a player may be handed from an addon. It was checked before playback, and can answer
// differently now, so the relay looks again at the start of everything it passes on.

import { isDirectMediaPrefix } from "@/services/playback/stream-health-check";

/**
 * `#EXTM3U` tolerant of a UTF-8 BOM or stray leading whitespace — some CDNs
 * prefix the magic, and an exact-offset match would stream the playlist
 * through unrewritten with its URIs bypassing the gateway.
 */
export function looksLikePlaylistHead(chunk: Buffer): boolean {
  let offset = 0;
  if (chunk.byteLength >= 3 && chunk[0] === 0xef && chunk[1] === 0xbb && chunk[2] === 0xbf) {
    offset = 3;
  }
  while (
    offset < chunk.byteLength &&
    (chunk[offset] === 0x20 ||
      chunk[offset] === 0x09 ||
      chunk[offset] === 0x0a ||
      chunk[offset] === 0x0d)
  ) {
    offset += 1;
  }
  return chunk.subarray(offset, offset + 7).equals(HLS_PLAYLIST_MAGIC);
}

/** `#EXTM3U`, as bytes — the same magic hls-relay sniffs. */
const HLS_PLAYLIST_MAGIC = Buffer.from("#EXTM3U", "latin1");

/** Enough of a file to tell what it is. */
export const EVIDENCE_BYTES = 256;
/** Shorter than any list with an address in it, and as long as an AES key. */
const HARMLESS_BYTES = 16;
const TEXT_SUBTITLES = /^\ufeff?(?:WEBVTT|\d+\s*[\r\n]|\[Script Info\])/;
/** Lists that mpv, VLC or FFmpeg open by themselves, and any other with an address on a line. */
const OTHER_LISTS =
  /^[\ufeff\s]*(?:ffconcat|(?:# )?mpv EDL|\[(?:playlist|reference)\]|<|RTSPtext|SMILtext)|(?:^|[\r\n\0])\s*(?:file\d*\s*=?\s*)?["']?[a-z][a-z0-9+.-]{1,9}:\/\//i;

/**
 * Whether the start of a playlist's part is a list of its own. Encrypted parts have no
 * recognizable start, so this names what may not pass, not what may.
 */
function isOtherList(head: Uint8Array): boolean {
  if (head.byteLength <= HARMLESS_BYTES) return false;
  const text = new TextDecoder("latin1").decode(head);
  if (TEXT_SUBTITLES.test(new TextDecoder().decode(head))) return false;
  return OTHER_LISTS.test(text) || /^[\t\n\f\r -~]{12}/.test(text);
}

/** Whether the player may have what starts like this. The start is what a player goes by. */
export function mayPass(
  entry: boolean,
  head: Buffer,
  { status, headers }: Pick<Response, "status" | "headers">,
): boolean {
  const from = /^bytes (\d+)-/.exec(headers.get("content-range")?.trim() ?? "")?.[1];
  if (status === 206 && from !== undefined && Number(from) > 0) return true;
  // Without one of its tags near the top, mpv takes HLS for a list of separate films.
  if (looksLikePlaylistHead(head)) return head.subarray(0, 1_024).includes("#EXT-X-");
  if (status >= 400 || head.byteLength <= HARMLESS_BYTES) return true;
  // The entry is what the check before playback looked at, so it can be held to the same.
  return entry ? isDirectMediaPrefix(head, false) : !isOtherList(head);
}

/** A playlist type would make a player read the bytes as one, whatever they are. */
export const isMediaType = (type: string): boolean =>
  /^(?:video|audio)\/(?!.*(?:mpegurl|scpls))/i.test(type);
