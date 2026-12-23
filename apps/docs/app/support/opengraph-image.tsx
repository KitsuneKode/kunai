import { SOCIAL_SIZE, socialCard } from "@/lib/brand/social-card";

export const alt = "Light a lantern, or bring your logo. Kunai stays free for everyone.";
export const size = SOCIAL_SIZE;
export const contentType = "image/png";

export default function OpenGraphImage() {
  return socialCard({
    headline: ["Help keep", "Kunai working"],
    line: "Light a lantern, or bring your logo. Kunai stays free for everyone.",
  });
}
