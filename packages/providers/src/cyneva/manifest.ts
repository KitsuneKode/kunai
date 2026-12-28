import { defineProviderManifest } from "@kunai/core";

import { localStreamPolicy } from "../shared/local-stream-policy";

export const CYNEVA_PROVIDER_ID = "cyneva" as const;

export const cynevaManifest = defineProviderManifest({
  id: CYNEVA_PROVIDER_ID,
  displayName: "Cyneva",
  aliases: ["cyneva.space"],
  description: "Films and series from Cyneva with optional external captions",
  domain: "cyneva.space",
  recommended: false,
  mediaKinds: ["movie", "series"],
  catalogIdentity: "tmdb",
  capabilities: ["source-resolve", "subtitle-resolve", "multi-source", "quality-ranked"],
  ...localStreamPolicy(CYNEVA_PROVIDER_ID),
});
