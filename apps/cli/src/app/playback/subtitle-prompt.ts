import { openSessionPicker } from "@/app/session/session-picker";
import type { Container } from "@/container";
import { resolveContentKind } from "@/domain/media/content-kind";
import { SUBTITLE_PREFERENCE_OPTIONS } from "@/domain/media/media-preferences";
import type { ShellMode, TitleInfo } from "@/domain/types";
import { normalizeIsoLanguageCode, subtitleLanguageDisplayName } from "@kunai/providers";

const offered = new WeakSet<Container>();
const languages = SUBTITLE_PREFERENCE_OPTIONS.filter((option) => /^[a-z]{2}$/.test(option.value));

export async function chooseSearchLanguage(container: Container, preferred: string | undefined) {
  const language = normalizeIsoLanguageCode(preferred);
  if (language) return language;
  const picked = await openSessionPicker(container.stateManager, {
    type: "subtitle_picker",
    options: languages.map(({ label, value }) => ({ label, value, detail: "Search once" })),
  });
  return languages.find((option) => option.value === picked)?.value;
}

/** Only a successful manual selection can offer this, once per running session. */
export async function offerAutomaticSearch(
  container: Container,
  title: TitleInfo,
  mode: ShellMode,
  language: string,
) {
  if (offered.has(container) || container.config.getRaw().subtitleAddon === true) return;
  offered.add(container);
  const kind = resolveContentKind(title, mode);
  if (kind === "video") return;
  const field = `${kind}LanguageProfile` as const;
  const name = subtitleLanguageDisplayName(language) ?? language;
  const changeLanguage = container.config.getRaw()[field].subtitle !== language;
  const action = await openSessionPicker(container.stateManager, {
    type: "subtitle_picker",
    options: [
      { value: "once", label: "Just this time", detail: "Keep automatic search off" },
      {
        value: "always",
        label: "Always find missing subtitles",
        detail: changeLanguage
          ? `Use ${name} for ${kind === "movie" ? "films" : kind} and search TheSubtitleDB automatically`
          : "Search TheSubtitleDB when your language is missing",
      },
    ],
  });
  if (action !== "always") return;
  const previous = container.config.getRaw();
  const patch = changeLanguage ? { [field]: { ...previous[field], subtitle: language } } : {};
  try {
    await container.config.update({ ...patch, subtitleAddon: true });
    await container.config.save();
  } catch {
    await container.config
      .update({
        ...(changeLanguage ? { [field]: previous[field] } : {}),
        subtitleAddon: previous.subtitleAddon,
      })
      .catch(() => {});
    container.stateManager.dispatch({
      type: "SET_PLAYBACK_FEEDBACK",
      note: "Could not save automatic subtitle search.",
    });
  }
}
