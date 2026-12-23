import art from "@/lib/brand/social-art/lantern.json";
import { SOCIAL_SIZE, SOCIAL_TYPE, socialCard } from "@/lib/brand/social-card";

export const alt = "Light a lantern, or bring your logo. Kunai stays free for everyone.";
export const size = SOCIAL_SIZE;
export const contentType = SOCIAL_TYPE;

export default function OpenGraphImage() {
  return socialCard({
    art,
    headline: ["Help keep", "Kunai working"],
    line: "Light a lantern, or bring your logo. Kunai stays free for everyone.",
  });
}
