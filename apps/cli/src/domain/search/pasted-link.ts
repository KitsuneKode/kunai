import { parsePlaybackTargetRef, type PlaybackTargetRef } from "@/domain/share/playback-target-ref";

/** A link typed or pasted into the search box, by what it names. */
export type PastedLink =
  | { readonly kind: "tmdb"; readonly type: "movie" | "series"; readonly id: string }
  | { readonly kind: "imdb"; readonly id: string }
  | { readonly kind: "anilist" | "mal"; readonly id: string }
  | {
      readonly kind: "youtube";
      readonly of: "video" | "playlist" | "channel";
      readonly id: string;
      readonly startSeconds?: number;
    }
  | { readonly kind: "share"; readonly ref: PlaybackTargetRef }
  /** A web address, but not one that names a title. */
  | { readonly kind: "unknown"; readonly host: string };

const KNOWN_HOSTS =
  /^(?:www\.|m\.|music\.)?(?:themoviedb\.org|imdb\.com|anilist\.co|myanimelist\.net|youtube\.com|youtu\.be)\//iu;

function readUrl(text: string): URL | null {
  const withScheme = /^https?:\/\//iu.test(text)
    ? text
    : KNOWN_HOSTS.test(text)
      ? `https://${text}`
      : null;
  if (!withScheme) return null;
  try {
    return new URL(withScheme);
  } catch {
    return null;
  }
}

/** Parse YouTube `t` / `start` timestamps like `90`, `90s`, `1m30s`, `1h2m3s`. */
export function parseYoutubeTimestampSeconds(raw: string | null | undefined): number | undefined {
  const value = raw?.trim().toLowerCase();
  if (!value) return undefined;
  if (/^\d+s?$/u.test(value)) {
    const secs = Number.parseInt(value, 10);
    return Number.isFinite(secs) && secs > 0 ? secs : undefined;
  }
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/u.exec(value);
  if (!match || (!match[1] && !match[2] && !match[3])) return undefined;
  const secs =
    Number.parseInt(match[1] ?? "0", 10) * 3600 +
    Number.parseInt(match[2] ?? "0", 10) * 60 +
    Number.parseInt(match[3] ?? "0", 10);
  return Number.isFinite(secs) && secs > 0 ? secs : undefined;
}

function youtubeTimestampFromUrl(url: URL): number | undefined {
  const fromQuery =
    parseYoutubeTimestampSeconds(url.searchParams.get("t")) ??
    parseYoutubeTimestampSeconds(url.searchParams.get("start"));
  if (fromQuery !== undefined) return fromQuery;
  const hashMatch = /(?:^|[#&])t=([^&]+)/iu.exec(url.hash);
  return parseYoutubeTimestampSeconds(hashMatch?.[1]);
}

function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function youtubeLink(url: URL, host: string): PastedLink | null {
  const path = url.pathname.split("/").filter(Boolean);
  const list = url.searchParams.get("list");
  const video =
    host === "youtu.be"
      ? path[0]
      : path[0] === "shorts" || path[0] === "live" || path[0] === "embed"
        ? path[1]
        : url.searchParams.get("v");
  // A video inside a playlist names the video: that is the page being watched.
  if (video && /^[\w-]{11}$/u.test(video)) {
    const startSeconds = youtubeTimestampFromUrl(url);
    return {
      kind: "youtube",
      of: "video",
      id: video,
      ...(startSeconds !== undefined ? { startSeconds } : undefined),
    };
  }
  if (list && /^[\w-]{10,64}$/u.test(list)) return { kind: "youtube", of: "playlist", id: list };
  if (path[0] === "channel" && path[1] && /^UC[\w-]{20,}$/u.test(path[1])) {
    return { kind: "youtube", of: "channel", id: path[1] };
  }
  const handle = path[0]?.startsWith("@") || path[0]?.startsWith("%40") ? decoded(path[0]) : null;
  // Handles may use any script: youtube.com/@café.
  if (handle && /^@[\p{L}\p{M}\p{N}_.\u00B7-]{2,64}$/u.test(handle)) {
    return { kind: "youtube", of: "channel", id: handle };
  }
  return null;
}

/** What `text` links to, or null when it is a plain search. */
export function parsePastedLink(text: string): PastedLink | null {
  const value = text.trim();
  if (!value || /\s/u.test(value)) return null;
  if (/^tt\d{7,10}$/u.test(value)) return { kind: "imdb", id: value };
  const ref = parsePlaybackTargetRef(value);
  if (ref) return { kind: "share", ref };
  const url = readUrl(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/^(?:www|m|music)\./u, "");
  const path = url.pathname;
  const named = ((): PastedLink | null => {
    if (host === "themoviedb.org") {
      const match = /^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?(movie|tv)\/(\d+)/u.exec(path);
      if (!match?.[2]) return null;
      return { kind: "tmdb", type: match[1] === "tv" ? "series" : "movie", id: match[2] };
    }
    if (host === "imdb.com") {
      const id = /\/title\/(tt\d{7,10})/u.exec(path)?.[1];
      return id ? { kind: "imdb", id } : null;
    }
    if (host === "anilist.co" || host === "myanimelist.net") {
      const id = /^\/anime\/(\d+)/u.exec(path)?.[1];
      return id ? { kind: host === "anilist.co" ? "anilist" : "mal", id } : null;
    }
    if (host === "youtube.com" || host === "youtu.be") return youtubeLink(url, host);
    return null;
  })();
  return named ?? { kind: "unknown", host };
}
