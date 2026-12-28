/**
 * Shared wait-predicate grammar for the agent drivers: `/pattern/` wait text
 * compiles to a RegExp (alternation, character classes); anything else is a
 * literal substring. Frames contain newlines — use `[\s\S]` to span lines.
 */
export function frameMatcher(needle: string): (frame: string) => boolean {
  const inner = /^\/(.+)\/$/.exec(needle)?.[1];
  if (inner === undefined) return (frame) => frame.includes(needle);
  const re = new RegExp(inner);
  return (frame) => re.test(frame);
}

/**
 * The surface's advertised key contract: `[x] label` hints, and the bare
 * `x label   y label` key row at the foot of a stage screen. Extracted mechanically so a key plan is built from what the surface
 * claims to support, not guessed.
 */
export function advertisedKeys(frame: string): readonly string[] {
  const keys = new Set<string>();
  for (const match of frame.matchAll(/\[([^\]\n]{1,24})\]/g)) {
    const key = match[1];
    if (key !== undefined) keys.add(key);
  }
  const footer = keyRow(frame).trim();
  const hints = footer.split(/ {3,}/).map((hint) => /^(\S+) [a-z]/i.exec(hint)?.[1]);
  if (hints.length > 1 && hints.every((key) => key !== undefined)) {
    for (const key of hints) if (key !== undefined && !key.startsWith("[")) keys.add(key);
  }
  return [...keys].sort();
}

/** Browse is up: nothing else draws its search field. */
export function onBrowse(frame: string): boolean {
  return frame.includes("❯") || /^Search \(focused\)/m.test(frame);
}

/** The remote is up: only the playing screen counts down what is left. */
export function onPlaying(frame: string): boolean {
  return /\d:\d\d left/.test(frame);
}

/** The key row at the foot of a stage screen. */
export function keyRow(frame: string): string {
  const lines = frame.trimEnd().split("\n");
  const last = lines.at(-1) ?? "";
  if (!last.trimStart().startsWith("╰")) return last;
  const inner = lines.at(-2)?.trim() ?? "";
  return inner.startsWith("│") && inner.endsWith("│") ? inner.slice(1, -1).trim() : last;
}

/** One of the lists of your things: its name on top, its keys at the foot. */
function listScreen(frame: string): string | null {
  if (!/ {2}Esc /.test(keyRow(frame))) return null;
  const named =
    /(?:^|\n) *(?:│ )?(Calendar|History|Queue|Up Next|Playlists|Saved|Downloads|Notifications)(?: {2,}[^\n]*)?\n/;
  return named.exec(frame)?.[1] ?? null;
}

/** A painted interactive surface, rather than a brand in startup output. */
export function bootSurface(frame: string): string | null {
  if (onBrowse(frame)) return "Browse";
  const list = listScreen(frame);
  if (list) return list;
  if (!/\[[^\]\n]+\]/.test(frame)) return null;
  if (/setup\s+\d+⁄\d+/.test(frame)) return "Setup";
  return (
    /(?:^|\n)\s*(Browse|Search|Trending|Recommendations|Surprise|Random|Post-play|Tracks|Choose episode|Settings|Playback|Error)\s*(?:\n|$)/.exec(
      frame,
    )?.[1] ?? null
  );
}
