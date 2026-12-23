import { stripCurrentLabel } from "@/domain/current-label";
import { isProviderEnabled, setProviderEnabled } from "@/domain/provider/provider-switches";

import {
  applyAnimeProviderOrder,
  applySeriesProviderOrder,
  applyYoutubeProviderOrder,
  resolveAnimeProviderOrder,
  resolveSeriesProviderOrder,
  resolveYoutubeProviderOrder,
} from "../provider-order";
import type { SettingRowDef, SettingsRegistryContext } from "../types";
import { configLabel } from "./shared";

function providerEnumOptions(ctx: SettingsRegistryContext, kind: "series" | "anime" | "youtube") {
  const options =
    kind === "series"
      ? ctx.seriesProviderOptions
      : kind === "anime"
        ? ctx.animeProviderOptions
        : ctx.youtubeProviderOptions;
  return options.map((option) => ({
    value: option.value,
    label: stripCurrentLabel(option.label),
    detail: option.detail,
  }));
}

function providerToggleRows(
  ctx: SettingsRegistryContext,
  kind: "series" | "anime" | "youtube",
): SettingRowDef[] {
  const options =
    kind === "series"
      ? ctx.seriesProviderOptions
      : kind === "anime"
        ? ctx.animeProviderOptions
        : ctx.youtubeProviderOptions;
  return options.map((option): SettingRowDef => ({
    kind: "boolean",
    id: `provider:enabled:${option.value}`,
    effectTiming: "next-playback",
    configKeys: ["disabledProviders"],
    label: stripCurrentLabel(option.label),
    detail:
      kind === "series"
        ? "For series and films. When it is off, Kunai never uses it"
        : kind === "anime"
          ? "For anime. When it is off, Kunai never uses it"
          : "For YouTube. When it is off, Kunai never uses it",
    read: (config) => isProviderEnabled(config.disabledProviders, option.value),
    write: (config, value) => ({
      ...config,
      disabledProviders: setProviderEnabled(config.disabledProviders, option.value, value),
    }),
  }));
}

export function providerSettingsRows(ctx: SettingsRegistryContext): SettingRowDef[] {
  return [
    {
      kind: "section",
      id: "section:sources",
      label: "Sources",
      tabLabel: "Sources",
      detail: "Where streams come from, and the order Kunai tries them",
    },
    {
      kind: "subheading",
      id: "subheading:providers",
      label: "Order",
      detail: "The source to try first, and the ones after it",
    },
    {
      kind: "enum",
      id: "provider",
      effectTiming: "next-playback",
      configKeys: ["provider"],
      label: "Series and films source",
      detail: "Tried first for series and films",
      options: providerEnumOptions(ctx, "series"),
      presentation: "submenu",
      read: (config) => config.provider,
      write: (config, value) => ({ ...config, provider: value }),
    },
    {
      kind: "enum",
      id: "animeProvider",
      effectTiming: "next-playback",
      configKeys: ["animeProvider"],
      label: "Anime source",
      detail: "Tried first for anime",
      options: providerEnumOptions(ctx, "anime"),
      presentation: "submenu",
      read: (config) => config.animeProvider,
      write: (config, value) => ({ ...config, animeProvider: value }),
    },
    {
      kind: "enum",
      id: "youtubeProvider",
      effectTiming: "next-playback",
      configKeys: ["youtubeProvider"],
      gate: { predicate: () => ctx.youtubeProviderOptions.length > 1 },
      label: "YouTube source",
      detail: "Tried first for YouTube",
      options: providerEnumOptions(ctx, "youtube"),
      presentation: "submenu",
      read: (config) => config.youtubeProvider,
      write: (config, value) => ({ ...config, youtubeProvider: value }),
    },
    {
      kind: "reorder",
      id: "providerPriority",
      effectTiming: "next-playback",
      configKeys: ["provider", "providerPriority"],
      label: configLabel("providerPriority"),
      detail: "The order Kunai tries sources for series and films",
      resolveOrder: resolveSeriesProviderOrder,
      applyOrder: applySeriesProviderOrder,
      providerOptions: (orderCtx) => orderCtx.seriesProviderOptions,
    },
    {
      kind: "reorder",
      id: "animeProviderPriority",
      effectTiming: "next-playback",
      configKeys: ["animeProvider", "animeProviderPriority"],
      label: configLabel("animeProviderPriority"),
      detail: "The order Kunai tries sources for anime",
      resolveOrder: resolveAnimeProviderOrder,
      applyOrder: applyAnimeProviderOrder,
      providerOptions: (orderCtx) => orderCtx.animeProviderOptions,
    },
    {
      kind: "reorder",
      id: "youtubeProviderPriority",
      effectTiming: "next-playback",
      configKeys: ["youtubeProvider", "youtubeProviderPriority"],
      gate: { predicate: () => ctx.youtubeProviderOptions.length > 1 },
      label: configLabel("youtubeProviderPriority"),
      detail: "The order Kunai tries sources for YouTube",
      resolveOrder: resolveYoutubeProviderOrder,
      applyOrder: applyYoutubeProviderOrder,
      providerOptions: (orderCtx) => orderCtx.youtubeProviderOptions,
    },
    {
      kind: "subheading",
      id: "subheading:provider-toggles",
      label: "Turn sources on and off",
      detail: "If nothing plays, turn a source back on here",
      configKeys: ["disabledProviders"],
    },
    ...providerToggleRows(ctx, "series"),
    ...providerToggleRows(ctx, "anime"),
    ...providerToggleRows(ctx, "youtube"),
  ];
}
