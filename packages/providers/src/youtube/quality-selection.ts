export type YoutubeQualityEntry = {
  readonly hasAudio?: boolean;
  readonly label: string;
  readonly rank: number;
  readonly formatId: string;
};

/** Height in pixels for a `"720p"`, `"1080p"`, or `"4K"`-style label, or undefined for `best`/`auto`. */
export function youtubeQualityHeight(label: string | undefined): number | undefined {
  if (!label) return undefined;
  const trimmed = label.trim().toLowerCase();
  if (/\b8k\d*\b/.test(trimmed)) return 4320;
  if (/\b(?:4k\d*|uhd)\b/.test(trimmed)) return 2160;
  if (/\b(?:2k\d*|qhd)\b/.test(trimmed)) return 1440;
  const match = /(\d{3,4})\s*p/.exec(trimmed);
  return match?.[1] ? Number.parseInt(match[1], 10) || undefined : undefined;
}

/**
 * Pick the rendition to select for a requested quality.
 *
 * A quality preference is a **ceiling**, not a wish. The previous selector did
 * an exact label match and fell back to `qualityLabels[0]` — and that list is
 * sorted highest-first, so asking for 720p on a video that only publishes 1080p
 * and 480p silently handed back 1080p. Missing the ceiling has to round *down*:
 * the user asked not to exceed a height, usually for bandwidth.
 *
 * When nothing sits at or below the ceiling, the smallest available rendition is
 * the closest honest answer — still not what was asked for, but the closest
 * thing in the direction that was asked for.
 */
export function selectYoutubeQuality(
  entries: readonly YoutubeQualityEntry[],
  qualityPreference: string | undefined,
): YoutubeQualityEntry | undefined {
  const first = entries[0];
  if (!first) return undefined;
  const pref = qualityPreference?.trim();
  if (!pref || pref === "best" || pref === "auto") return first;

  const formatId = pref.startsWith("#") ? pref.slice(1) : pref;
  const exact = entries.find((entry) => entry.label === pref || entry.formatId === formatId);
  if (exact) return exact;

  const ceiling = youtubeQualityHeight(pref);
  if (ceiling === undefined) return first;

  let bestUnderCeiling: YoutubeQualityEntry | undefined;
  let smallest: YoutubeQualityEntry = first;
  for (const entry of entries) {
    if (entry.rank <= ceiling && (!bestUnderCeiling || entry.rank > bestUnderCeiling.rank)) {
      bestUnderCeiling = entry;
    }
    if (entry.rank < smallest.rank) smallest = entry;
  }
  return bestUnderCeiling ?? smallest;
}

/**
 * Live formats with sound in them open directly, so they are preferred, but
 * never above the quality asked for and never over a format picked by id.
 */
export function preferLiveWithSound(
  entries: readonly YoutubeQualityEntry[],
  qualityPreference: string | undefined,
): readonly YoutubeQualityEntry[] {
  if (qualityPreference?.trim().startsWith("#")) return entries;
  const ceiling = youtubeQualityHeight(qualityPreference) ?? Number.POSITIVE_INFINITY;
  const withSound = entries.filter((entry) => entry.hasAudio === true && entry.rank <= ceiling);
  return withSound.length > 0 ? withSound : entries;
}
