// What someone in the room is watching, told by its Syncplay "file name"
//
// Syncplay compares file names. Kunai streams have none, so it sends the title
// and the episode, "Severance S02E03", or their hash when the person hides it.

import { createHash } from "node:crypto";

export type Watching = {
  readonly title: string;
  /** Absent for a film or a single video. */
  readonly episode?: { readonly season: number; readonly episode: number };
};

/** How another file relates to the one here. */
export type FileMatch =
  | { readonly kind: "same" }
  /** Another episode of the same show. */
  | { readonly kind: "episode"; readonly season: number; readonly episode: number }
  /** Something else entirely. */
  | { readonly kind: "other" }
  /** A file name that does not say. */
  | { readonly kind: "unknown" };

const HASH = /^[0-9a-f]{12}$/;
const SEASON_EPISODE = /\bS(\d{1,3})[ ._-]*E(\d{1,4})\b/i;
/** `[Group] Show - 12 [1080p]`, how anime files are named. */
const DASH_EPISODE = /\s-\s(\d{1,4})(?:v\d)?(?=$|[\s[(.])/;

const two = (value: number) => String(value).padStart(2, "0");
const words = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export function fileName({ title, episode }: Watching): string {
  return episode ? `${title} S${two(episode.season)}E${two(episode.episode)}` : title;
}

/** Syncplay's own way to hide a file name: people with the same one still match. */
export function hiddenFileName(name: string): string {
  return createHash("sha256")
    .update(name.replace(/[-~_.[\](): ]/g, ""))
    .digest("hex")
    .slice(0, 12);
}

function readName(name: string, season: number) {
  const coded = SEASON_EPISODE.exec(name);
  if (coded) {
    return {
      title: words(name.slice(0, coded.index)),
      season: Number(coded[1]),
      episode: Number(coded[2]),
    };
  }
  const dashed = DASH_EPISODE.exec(name);
  if (!dashed) return null;
  return {
    title: words(name.slice(0, dashed.index).replace(/^\[[^\]]*\]/, "")),
    season,
    episode: Number(dashed[1]),
  };
}

/**
 * `before` is the file that person had open until now. The same show can carry
 * another name on their source, so moving inside it counts even when it does.
 */
export function matchFile(
  theirs: string,
  mine: Watching,
  { before, trusted }: { readonly before?: string; readonly trusted: boolean },
): FileMatch {
  const own = fileName(mine);
  if (words(theirs) === words(own) || theirs === hiddenFileName(own)) return { kind: "same" };
  if (HASH.test(theirs)) return matchHidden(theirs, mine);

  const { episode } = mine;
  const read = readName(theirs, episode?.season ?? 1);
  if (!episode) {
    // A file on disk carries more than its title: "Dune.2021.1080p.mkv".
    if (!read && words(theirs).startsWith(words(mine.title))) return { kind: "same" };
    return { kind: trusted || read ? "other" : "unknown" };
  }
  if (!read) return { kind: trusted ? "other" : "unknown" };
  if (read.season === episode.season && read.episode === episode.episode) return { kind: "same" };
  const known = [words(mine.title), before && readName(before, episode.season)?.title];
  return known.includes(read.title)
    ? { kind: "episode", season: read.season, episode: read.episode }
    : { kind: "other" };
}

/** A hash says nothing, but the episodes someone would go to next can be tried. */
function matchHidden(theirs: string, { title, episode }: Watching): FileMatch {
  if (!episode) return { kind: "unknown" };
  const near = [
    { season: episode.season, episode: episode.episode + 1 },
    { season: episode.season, episode: episode.episode - 1 },
    { season: episode.season + 1, episode: 1 },
  ];
  const found = near.find((at) => theirs === hiddenFileName(fileName({ title, episode: at })));
  return found ? { kind: "episode", ...found } : { kind: "unknown" };
}

/** How far two copies may differ before the same second can be another scene. */
const SAME_LENGTH_SECONDS = 3;

/** Seconds theirs is longer, negative when shorter, or null when close enough. */
export function lengthGap(theirs: number, mine: number): number | null {
  if (!(theirs > 0) || !(mine > 0)) return null;
  const gap = Math.round(theirs - mine);
  return Math.abs(gap) > SAME_LENGTH_SECONDS ? gap : null;
}
