import { parsePlaybackTargetRef, type PlaybackTargetRef } from "@/domain/share/playback-target-ref";

/** A link typed or pasted into the search box, by what it names. */
export type PastedLink =
  | { readonly kind: "tmdb"; readonly type: "movie" | "series"; readonly id: string }
  | { readonly kind: "imdb"; readonly id: string }
  | { readonly kind: "anilist" | "mal"; readonly id: string }
  | { readonly kind: "youtube"; readonly of: "video" | "playlist"; readonly id: string }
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

function youtubeLink(url: URL, host: string): PastedLink | null {
  const path = url.pathname.split("/").filter(Boolean);
  const list = url.searchParams.get("list");
  const video =
    host === "youtu.be"
      ? path[0]
      : path[0] === "shorts" || path[0] === "live"
        ? path[1]
        : url.searchParams.get("v");
  // A video inside a playlist names the video: that is the page being watched.
  if (video && /^[\w-]{11}$/u.test(video)) return { kind: "youtube", of: "video", id: video };
  if (list && /^[\w-]{10,64}$/u.test(list)) return { kind: "youtube", of: "playlist", id: list };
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
