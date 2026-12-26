import type { SettingRowDef, SettingsRegistryContext } from "../types";
import { addonSettingsRows } from "./addons";
import { generalSettingsRows } from "./general";
import { keySettingsRows } from "./keys";
import { playbackSettingsRows } from "./playback";
import { presenceSettingsRows } from "./presence";
import { privacySettingsRows } from "./privacy";
import { providerSettingsRows } from "./providers";
import { relaySettingsRows } from "./relay";
import { syncSettingsRows } from "./sync";
import { togetherSettingsRows } from "./together";
import { youtubeSettingsRows } from "./youtube";

export function buildSettingsRegistry(ctx: SettingsRegistryContext): SettingRowDef[] {
  return [
    ...generalSettingsRows(ctx),
    ...providerSettingsRows(ctx),
    ...addonSettingsRows(ctx),
    ...relaySettingsRows(ctx),
    ...youtubeSettingsRows(ctx),
    ...playbackSettingsRows(ctx),
    {
      kind: "section",
      id: "section:accounts",
      label: "Accounts",
      tabLabel: "Accounts",
      detail: "AniList, TMDB, Discord, watching together and your own keys",
    },
    ...syncSettingsRows(ctx),
    ...keySettingsRows(ctx),
    ...presenceSettingsRows(ctx),
    ...togetherSettingsRows(),
    ...privacySettingsRows(ctx),
  ];
}
