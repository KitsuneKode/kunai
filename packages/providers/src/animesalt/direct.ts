import type { CoreProviderModule } from "@kunai/core";

import { ravokPayload } from "../animelok/direct";
import { extractRavokVideoHash } from "../piratexplay/site";
import { readBoundedTextBody } from "../shared/bounded-text-body";
import { resolveAnilistCatalogId } from "../shared/catalog-id";
import { resolveMultiSourceProvider } from "../shared/multi-source-resolver";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { createDirectProviderResponseFetch } from "../shared/provider-json-fetch";
import { normalizeTitleKey } from "../shared/provider-title-match";
import { ANIMESALT_PROVIDER_ID, animesaltManifest } from "./manifest";

const origin = "https://animesalt.cx";
const page = createDirectProviderResponseFetch(ANIMESALT_PROVIDER_ID, "Anime Salt", 5000);

function isConnectionReset(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ("code" in error && error.code === "ECONNRESET") return true;
  return /ECONNRESET|socket hang up/i.test(error.message);
}

async function fetchEpisodePage(
  context: Parameters<typeof page>[0],
  url: string,
): Promise<Response> {
  try {
    return await page(context, url, "episode");
  } catch (error) {
    if (context.signal?.aborted || !isConnectionReset(error)) throw error;
    return page(context, url, "episode");
  }
}

export const animesaltProviderModule: CoreProviderModule = {
  providerId: ANIMESALT_PROVIDER_ID,
  manifest: animesaltManifest,
  resolve(input, context) {
    return resolveMultiSourceProvider({
      providerId: ANIMESALT_PROVIDER_ID,
      label: "Anime Salt",
      input,
      context,
      supportedMediaKinds: ["anime"],
      unsupportedMessage: "Anime Salt requires anime",
      requireVerifiedStream: true,
      maxGateProbes: 1,
      resolveGateTimeoutMs: 3500,
      fetchPayload: async () => {
        const name = normalizeTitleKey(input.title.title);
        const season = input.episode?.season ?? 1;
        const episode = selectProviderEpisodeNumber(input.episode);
        if (
          !name ||
          !Number.isSafeInteger(season) ||
          season < 1 ||
          !Number.isSafeInteger(episode) ||
          episode < 1
        )
          return null;
        const url =
          origin +
          "/episode/" +
          encodeURIComponent(name.replaceAll(" ", "-")) +
          "-" +
          season +
          "x" +
          episode +
          "/";
        const response = await fetchEpisodePage(context, url);
        const html = await readBoundedTextBody(response.body, undefined, context.signal);
        if (!html) return null;
        const canonical = /<meta\s+property="og:url"\s+content="([^"]+)"/i.exec(html)?.[1];
        const heading = /<h1\b[^>]*>([^<]+)<\/h1>/i.exec(html)?.[1];
        if (
          canonical !== url ||
          !heading ||
          normalizeTitleKey(heading.replaceAll("&#039;", "'").replaceAll("&amp;", "&")) !== name
        )
          return null;
        const hash = extractRavokVideoHash(html);
        return hash
          ? ravokPayload(
              context,
              hash,
              origin,
              ANIMESALT_PROVIDER_ID,
              "Anime Salt",
              resolveAnilistCatalogId(input.title),
            )
          : null;
      },
    });
  },
};
