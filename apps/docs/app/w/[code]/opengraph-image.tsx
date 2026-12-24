import art from "@/lib/brand/social-art/share.json";
import { SOCIAL_SIZE, SOCIAL_TYPE_PNG, socialCardPng } from "@/lib/brand/social-card";
import { splitHeadline } from "@/lib/brand/split-headline";
import { positionFor, startFor, titleFor } from "@/lib/share-presentation";
import { decodePlaybackTargetWebCode } from "@kunai/types";

export const alt = "A title shared with Kunai";
export const size = SOCIAL_SIZE;
export const contentType = SOCIAL_TYPE_PNG;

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
      art,
      headline: ["This link", "is incomplete"],
      line: "Ask for the whole link again.",
    });
  }

  const { ref } = shared;
  return socialCardPng({
    art,
    headline: splitHeadline(titleFor(ref), "Shared with Kunai"),
    line: [positionFor(ref), startFor(ref)].filter(Boolean).join(", "),
  });
}
