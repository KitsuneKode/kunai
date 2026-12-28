import { cleanName, parseServer } from "@/domain/together/room";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";

import type { SettingRowDef } from "../types";

const change = (
  config: KitsuneConfig,
  part: Partial<KitsuneConfig["watchTogether"]>,
): KitsuneConfig => ({ ...config, watchTogether: { ...config.watchTogether, ...part } });

export function togetherSettingsRows(): SettingRowDef[] {
  return [
    {
      kind: "subheading",
      id: "subheading:together",
      label: "Watch together",
      detail: "Rooms where play, pause and jumps are shared. Nothing is sent until you join one",
    },
    {
      kind: "text",
      id: "watchTogetherName",
      effectTiming: "next-playback",
      configKeys: ["watchTogether"],
      label: "Your name in rooms",
      detail: "The server and everyone in the room see it",
      placeholder: "Guest",
      read: (config) => config.watchTogether.name,
      apply: (config, value) => change(config, { name: cleanName(value) }),
      // Anything can be made into a name, and nothing at all is "Guest".
      validate: () => null,
    },
    {
      kind: "boolean",
      id: "watchTogetherHideTitle",
      effectTiming: "next-playback",
      configKeys: ["watchTogether"],
      label: "Hide the title",
      detail: "Send a code that only people with the same title can match",
      read: (config) => config.watchTogether.hideTitle,
      write: (config, value) => change(config, { hideTitle: value }),
    },
    {
      kind: "boolean",
      id: "watchTogetherWait",
      effectTiming: "next-playback",
      configKeys: ["watchTogether"],
      label: "Wait for everyone",
      detail: "Rooms you make pause while someone's video loads",
      read: (config) => config.watchTogether.wait,
      write: (config, value) => change(config, { wait: value }),
    },
    {
      kind: "text",
      id: "watchTogetherServer",
      effectTiming: "next-playback",
      configKeys: ["watchTogether"],
      label: "Your own Syncplay server",
      detail: "For rooms you make. Empty uses the public ones at syncplay.pl",
      placeholder: "syncplay.example.org:8999",
      read: (config) => config.watchTogether.server,
      apply: (config, value) => change(config, { server: parseServer(value) ?? "" }),
      validate: (value) =>
        !value.trim() || parseServer(value) ? null : "Type a server like syncplay.example.org:8999",
    },
  ];
}
