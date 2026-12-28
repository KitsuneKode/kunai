import type { StreamInfo } from "@/domain/types";
import { blockedLiteralTargetReason } from "@kunai/core";

const MAX_SUBTITLES = 12;
const languageNames = new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });

/** The language's name, else what the source calls the track. */
function languageLabel(language: string | undefined, display: string | undefined): string {
  const named =
    language && /^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(language) && languageNames.of(language);
  return named || display?.trim() || "Subtitles";
}

/** One subtitle per language, the chosen one first, from addresses the gateway will open. */
export function phoneSubtitles(
  stream: Pick<StreamInfo, "subtitle" | "subtitleList">,
): readonly { readonly url: string; readonly label: string; readonly language: string }[] {
  const tracks = stream.subtitleList ?? [];
  const chosen = stream.subtitle;
  const ordered = chosen
    ? [
        tracks.find((track) => track.url === chosen) ?? { url: chosen },
        ...tracks.filter((track) => track.url !== chosen),
      ]
    : tracks;
  const seen = new Set<string>();
  return ordered
    .map((track) => ({
      url: track.url,
      language: track.language ?? "und",
      label: languageLabel(track.language, track.display),
    }))
    .filter(({ url, label }) => {
      if (blockedLiteralTargetReason(url) !== null || seen.has(label)) return false;
      seen.add(label);
      return true;
    })
    .slice(0, MAX_SUBTITLES);
}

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
