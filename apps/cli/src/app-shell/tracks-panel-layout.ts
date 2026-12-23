// Words for the rows of the tracks list

/**
 * Four "English" rows from different releases cannot be told apart, so repeats
 * are numbered. The number leads because a narrow row is cut from the right.
 */
export function disambiguateSubtitleLabels(
  rows: readonly { readonly label: string; readonly detail?: string }[],
): string[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.label, (counts.get(row.label) ?? 0) + 1);

  const seen = new Map<string, number>();
  return rows.map((row) => {
    if ((counts.get(row.label) ?? 0) < 2) return row.label;
    const ordinal = (seen.get(row.label) ?? 0) + 1;
    seen.set(row.label, ordinal);
    const detail = row.detail?.trim();
    const numbered = `${row.label} #${String(ordinal)}`;
    return detail && detail !== row.label ? `${numbered}, ${detail}` : numbered;
  });
}

/** Why something did not play, in two or three words. The rest is in diagnostics. */
export function compactTrackFailureReason(reason: string | undefined): string {
  const normalized = (reason ?? "").toLowerCase();
  if (/timeout|timed out/.test(normalized)) return "took too long";
  if (/offline|network/.test(normalized)) return "no connection";
  if (/403|forbidden|unauthorized|401/.test(normalized)) return "refused";
  if (/404|not found/.test(normalized)) return "not found";
  if (/deprecated|endpoint/.test(normalized)) return "server is down";
  if (/no playable|no stream|exposed/.test(normalized)) return "had no stream";
  return "didn't work";
}

/** Ordinary rows show media facts; raw routes and failure traces stay in diagnostics. */
export function compactTrackDetail(detail: string | undefined): string | undefined {
  if (!detail) return undefined;
  const facts = detail.match(
    /(?:\b(?:4K|\d{3,4}p)\b|\b\d+ subtitles?\b|\b(?:English|Japanese|Hindi|French|Spanish|German|Original) audio\b|\b(?:hardsub|soft subs)\b|Best available[^·]*|Currently[^·]*)/gi,
  );
  return facts ? [...new Set(facts.map((fact) => fact.trim()))].join(", ") : undefined;
}
