import art from "@/lib/brand/social-art/support.json";
import { SOCIAL_SIZE, SOCIAL_TYPE, socialCard } from "@/lib/brand/social-card";

export const alt = "Sponsor Kunai: help fix broken streams and test playback.";
export const size = SOCIAL_SIZE;
export const contentType = SOCIAL_TYPE;

export default function OpenGraphImage() {
  return socialCard({
    art,
    headline: ["Help keep", "Kunai", "playing"],
    line: "Help fix broken streams and test playback on Linux, macOS and Windows.",
  });
}
