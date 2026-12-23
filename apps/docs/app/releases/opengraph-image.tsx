import { SOCIAL_SIZE, socialCard } from "@/lib/brand/social-card";

export const alt = "Every release, and what changed in it.";
export const size = SOCIAL_SIZE;
export const contentType = "image/png";

export default function OpenGraphImage() {
  return socialCard({
    headline: ["What is new", "in Kunai"],
    line: "Every release, and what changed in it.",
  });
}
