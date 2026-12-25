/** A browser's `<track>` reads WebVTT only; sources mostly send SubRip. */
const SRT_TIME = /(\d{1,2}:\d{2}:\d{2})[,.](\d{1,3})/g;
const ASS_OVERRIDE = /\{\\[^}]*\}/g;

/** The same subtitles as WebVTT, or null for a format a browser cannot be given (such as ASS). */
export function toWebVtt(source: string): string | null {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/^\s*WEBVTT/.test(text)) return text.trimStart();
  if (!/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(text)) return null;
  const cues = text
    .split("\n")
    .map((line) =>
      line.includes("-->")
        ? line.replace(SRT_TIME, (_all, time: string, ms: string) => {
            const [hours = "", ...rest] = time.split(":");
            return `${hours.padStart(2, "0")}:${rest.join(":")}.${ms.padEnd(3, "0")}`;
          })
        : line.replace(ASS_OVERRIDE, ""),
    )
    .join("\n");
  return `WEBVTT\n\n${cues.trimStart()}`;
}
