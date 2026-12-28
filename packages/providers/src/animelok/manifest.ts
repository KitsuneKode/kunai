import { defineProviderManifest } from "@kunai/core";

import { localStreamPolicy } from "../shared/local-stream-policy";

export const ANIMELOK_PROVIDER_ID = "animelok" as const;

export const animelokManifest = defineProviderManifest({
  id: ANIMELOK_PROVIDER_ID,
  displayName: "AnimeLok",
  aliases: ["animelok.cc"],
  description: "Multi-language anime matched by AniList episode with Ravok playback",
  domain: "animelok.cc",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
  capabilities: ["source-resolve", "subtitle-resolve", "quality-ranked"],
  ...localStreamPolicy(ANIMELOK_PROVIDER_ID),
});
