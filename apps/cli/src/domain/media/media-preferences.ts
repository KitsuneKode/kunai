/**
 * The catalog of audio/subtitle choices Kunai offers, and which one it
 * recommends.
 *
 * One list, two surfaces. Setup and `/settings` each used to carry their own:
 * setup offered en/none/interactive/ja/es/fr while settings offered
 * en/interactive/none/ar/fr/de/es/ja, with different ordering and different
 * labels for the same value ("Ask me each time" vs "Pick interactively"). A user
 * who set a language in setup could not find the same wording again in settings.
 *
 * This lives in `domain/` because it is pure vocabulary with no I/O, which is
 * also what lets both app-shell consumers import it without either one owning
 * the other. The shape is structurally compatible with the settings registry's
 * `EnumOption`.
 */
export type MediaPreferenceOption = {
  readonly value: string;
  readonly label: string;
  readonly detail: string;
};

export const AUDIO_PREFERENCE_OPTIONS: readonly MediaPreferenceOption[] = [
  {
    value: "original",
    label: "Original",
    detail: "Use the language the title was made in",
  },
  ...Object.entries({
    en: "English",
    ja: "Japanese",
    hi: "Hindi",
    ko: "Korean",
    pt: "Portuguese",
    es: "Spanish",
    fr: "French",
    de: "German",
  }).map(([value, label]) => ({ value, label, detail: `Prefer ${label} audio when available` })),
  { value: "dub", label: "Any dub", detail: "Prefer any dubbed track over the original" },
];

export const SUBTITLE_PREFERENCE_OPTIONS: readonly MediaPreferenceOption[] = [
  { value: "en", label: "English", detail: "English subtitles by default" },
  { value: "interactive", label: "Pick each time", detail: "Choose subtitles per episode" },
  { value: "none", label: "None", detail: "No subtitles unless you turn them on" },
  ...Object.entries({
    hi: "Hindi",
    ko: "Korean",
    pt: "Portuguese",
    ar: "Arabic",
    de: "German",
    es: "Spanish",
    fr: "French",
    ja: "Japanese",
  }).map(([value, label]) => ({ value, label, detail: `${label} subtitles` })),
];

/**
 * Provider-stream quality ceiling — the vocabulary behind the per-lane
 * `*.quality` profile keys. Lives here for the same reason as the language
 * lists: settings rows, download options, and `--quality` all read one list,
 * and a second copy is how the surfaces drift.
 */
export const PROVIDER_QUALITY_PREFERENCE_OPTIONS: readonly MediaPreferenceOption[] = [
  { value: "best", label: "Best available", detail: "Highest resolution the source offers" },
  { value: "2160p", label: "2160p (4K)", detail: "4K UHD ceiling when the source offers it" },
  { value: "1440p", label: "1440p", detail: "QHD ceiling for high-DPI displays" },
  { value: "1080p", label: "1080p", detail: "Full HD ceiling — balances quality and bandwidth" },
  { value: "720p", label: "720p", detail: "HD ceiling for slower connections" },
  { value: "480p", label: "480p", detail: "SD ceiling for tight bandwidth" },
];

/**
 * What setup pre-selects, and what skipping a step writes.
 *
 * `original` rather than a named language on purpose: it already resolves to
 * Japanese for anime and to the native track for everything else, so one value
 * is right across all three lanes without asking which lane the user cares
 * about.
 */
export const RECOMMENDED_AUDIO_PREFERENCE = "original";
export const RECOMMENDED_SUBTITLE_PREFERENCE = "en";

export type MediaPreferenceKind = "audio" | "subtitle";

export type MediaPreference = {
  readonly kind: MediaPreferenceKind;
  readonly value: string;
};

export function isSubtitlePreferenceDisabled(value: string): boolean {
  return value === "none";
}

export function describeMediaPreference(preference: MediaPreference): string {
  if (preference.kind === "subtitle") return describeSubtitlePreference(preference.value);
  if (preference.value === "original") return "Original audio";
  if (preference.value === "dub") return "Dub audio";
  return `Audio ${preference.value}`;
}

export function describeSubtitlePreference(value: string): string {
  if (isSubtitlePreferenceDisabled(value)) return "Subtitles off";
  if (value === "interactive" || value === "fzf") return "Pick subtitles each time";
  return `Subtitle ${value}`;
}

export function describeSubtitleFallback(input: {
  readonly requested: string;
  readonly availableLanguages: readonly string[];
}): string {
  if (isSubtitlePreferenceDisabled(input.requested)) return "Subtitles disabled by preference";
  if (input.availableLanguages.includes(input.requested)) {
    return `Using preferred subtitles (${input.requested})`;
  }
  if (input.availableLanguages.includes("en"))
    return "Preferred subtitles unavailable; using English";
  if (input.availableLanguages.length > 0) {
    return `Preferred subtitles unavailable; using ${input.availableLanguages[0]}`;
  }
  return "No soft subtitles available";
}
