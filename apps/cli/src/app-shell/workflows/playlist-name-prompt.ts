import { chooseTextInputShell, normalizeTextInputValue } from "@/app-shell/pickers";
import type { Container } from "@/container";

const DAY = new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric" });

/** Named for the day it is here, not the day it is in London. */
export function defaultPlaylistNameSuggestion(now = new Date()): string {
  return `Playlist, ${DAY.format(now)}`;
}

export async function promptPlaylistName(
  _container: Container,
  {
    title,
    subtitle,
    initialValue,
  }: {
    title: string;
    subtitle: string;
    initialValue?: string;
  },
): Promise<string | null> {
  const entered = await chooseTextInputShell({
    title,
    subtitle,
    initialValue: initialValue ?? defaultPlaylistNameSuggestion(),
    placeholder: "Playlist name",
    label: "Playlist name",
  });
  return entered ? normalizeTextInputValue(entered) : null;
}
