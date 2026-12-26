import animeArt from "@/lib/brand/social-art/share-anime.json";
import filmArt from "@/lib/brand/social-art/share-film.json";
import seriesArt from "@/lib/brand/social-art/share-series.json";
import youtubeArt from "@/lib/brand/social-art/share-youtube.json";
import { headlineSize, SOCIAL_SIZE, SOCIAL_TYPE_PNG, socialCardPng } from "@/lib/brand/social-card";
import { splitToFit } from "@/lib/brand/split-headline";
import { positionFor, startFor, titleFor } from "@/lib/share-presentation";
import { decodePlaybackTargetWebCode } from "@kunai/types";

export const alt = "A title shared with Kunai";
export const size = SOCIAL_SIZE;
export const contentType = SOCIAL_TYPE_PNG;

/** Each kind of title has its own picture, so a link shows what it is before it is read. */
const ART = { movie: filmArt, series: seriesArt, anime: animeArt, video: youtubeArt } as const;

/**
 * The card a person actually sees when a share link is pasted into WhatsApp,
 * Twitter, or Discord.
 *
 * The share code already carries the title, so the unfurl names the work rather
 * than describing the docs site. Everything comes out of the code itself: this
 * route never fetches poster art, which would put TMDB/AniList in the unfurl
 * latency path and tell them which titles get shared.
 *
 * A code that does not decode falls back to the generic card. Unfurlers treat a
 * failed image as no image at all, so throwing here would cost the preview.
 */
export default async function ShareOpenGraphImage({
  params,
}: {
  readonly params: Promise<{ readonly code: string }>;
}) {
  const { code } = await params;
  const shared = decodePlaybackTargetWebCode(code);

  if (!shared) {
    return socialCardPng({
      art: filmArt,
      headline: ["This link", "is incomplete"],
      line: "Ask for the whole link again.",
    });
  }

  const { ref } = shared;
  const art = ART[ref.kind];
  return socialCardPng({
    art,
    headline: splitToFit(titleFor(ref), "Shared with Kunai", (lines) =>
      headlineSize(lines, art.textWidth),
    ),
    line: [ref.room && "Watch together", positionFor(ref), startFor(ref)]
      .filter(Boolean)
      .join(", "),
  });
}
