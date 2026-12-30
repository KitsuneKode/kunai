import type { CoreProviderModule } from "@kunai/core";
import { ProviderHttpError, type ProviderRuntimeContext, type TitleIdentity } from "@kunai/types";

import { ravokPayload } from "../animelok/direct";
import { extractRavokVideoHash } from "../piratexplay/site";
import { readBoundedTextBody } from "../shared/bounded-text-body";
import { resolveAnilistCatalogId } from "../shared/catalog-id";
import { resolveMultiSourceProvider } from "../shared/multi-source-resolver";
import { selectProviderEpisodeNumber } from "../shared/provider-episode-number";
import { createDirectProviderResponseFetch } from "../shared/provider-json-fetch";
import { normalizeTitleKey } from "../shared/provider-title-match";
import { retryOnceAfterReset } from "../shared/retry-after-reset";
import { ANIMESALT_PROVIDER_ID, animesaltManifest } from "./manifest";

const origin = `https://${animesaltManifest.domain}`;
const page = createDirectProviderResponseFetch(ANIMESALT_PROVIDER_ID, "Anime Salt", 5000);

function slug(name: string) {
  return encodeURIComponent(name.replaceAll(" ", "-"));
}

async function checkedPage(
  context: ProviderRuntimeContext,
  path: string,
  name: string,
  year?: number,
) {
  const url = origin + path;
  const response = await retryOnceAfterReset(context, () => page(context, url, "episode"));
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
  if (year !== undefined && Number(/<\/svg>\s*(\d{4})\s*<\/div>/i.exec(html)?.[1]) !== year)
    return null;
  return html;
}

async function findPage(
  context: ProviderRuntimeContext,
  title: TitleIdentity,
  name: string,
  season: number,
  episode: number,
) {
  const episodePath = (key: string, n: number) =>
    "/episode/" + slug(key) + "-" + n + "x" + episode + "/";
  try {
    return await checkedPage(context, episodePath(name, season), name);
  } catch (error) {
    // Recover only a missing path. A refusal, a mismatched page, or an explicit later season is final.
    if (
      !(error instanceof ProviderHttpError) ||
      error.status !== 404 ||
      context.signal?.aborted ||
      season !== 1 ||
      !title.year
    )
      throw error;
  }

  if (episode === 1) {
    const movie = name.endsWith(" the movie") ? name : name + " the movie";
    return checkedPage(context, "/movies/" + slug(movie) + "/", movie, title.year);
  }

  // Some series use the shorter name before a translated subtitle. Require
  // the release year and an explicit season range before reading another episode.
  const [prefix, suffix] = title.title.split(":");
  const shortName = normalizeTitleKey(prefix ?? "");
  const key =
    suffix && shortName.length >= 6 && !/\b(?:season|part|movie|ova|special)\b/i.test(suffix)
      ? shortName
      : name;
  const listing = await checkedPage(context, "/series/" + slug(key) + "/", key, title.year);
  if (!listing) return null;
  const matches = new Set<number>();
  for (const [, raw, label, first, last] of listing.matchAll(
    /data-season="(\d{1,4})">Season (\d{1,4}) • (\d{1,6})-(\d{1,6})\b/g,
  )) {
    if (raw === label && Number(raw) > 0 && Number(first) <= episode && episode <= Number(last))
      matches.add(Number(raw));
  }
  // A shortened title can retain season one. Absolute numbering instead
  // needs a unique later season, never a guess across overlapping ranges.
  if (key !== name) {
    const path = episodePath(key, 1);
    return matches.has(1) && listing.includes(`href="${origin}${path}"`)
      ? checkedPage(context, path, key)
      : null;
  }
  const [mapped] = matches;
  if (matches.size !== 1 || !mapped || mapped === 1) return null;
  return checkedPage(context, episodePath(key, mapped), key);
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
        const html = await findPage(context, input.title, name, season, episode);
        if (!html) return null;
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
