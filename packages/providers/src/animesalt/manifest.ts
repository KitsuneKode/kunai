import { defineProviderManifest } from "@kunai/core";

import { localStreamPolicy } from "../shared/local-stream-policy";

export const ANIMESALT_PROVIDER_ID = "animesalt" as const;

export const animesaltManifest = defineProviderManifest({
  id: ANIMESALT_PROVIDER_ID,
  displayName: "Anime Salt",
  aliases: ["animesalt.cx", "animesalt.pw"],
  description: "Anime matched by series name, season and episode with Ravok playback",
  domain: "animesalt.pw",
  recommended: false,
  mediaKinds: ["anime"],
  catalogIdentity: "anilist",
  capabilities: ["source-resolve", "subtitle-resolve", "quality-ranked"],
  ...localStreamPolicy(ANIMESALT_PROVIDER_ID),
});
