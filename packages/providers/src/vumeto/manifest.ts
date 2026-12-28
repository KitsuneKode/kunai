import { defineProviderManifest } from "@kunai/core";

import { localStreamPolicy } from "../shared/local-stream-policy";

export const VUMETO_PROVIDER_ID = "vumeto" as const;

export const vumetoManifest = defineProviderManifest({
  id: VUMETO_PROVIDER_ID,
  displayName: "Vumeto",
  aliases: ["vumeto.live", "player.vumeto.live"],
  description: "Movies and series via Vumeto's Astra (stream-library) multi-audio HLS backend",
  domain: "vumeto.live",
  recommended: false,
  mediaKinds: ["movie", "series"],
  catalogIdentity: "tmdb",
  capabilities: ["source-resolve", "subtitle-resolve", "quality-ranked"],
  ...localStreamPolicy(VUMETO_PROVIDER_ID),
});
