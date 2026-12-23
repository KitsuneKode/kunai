import art from "@/lib/brand/social-art/releases.json";
import { SOCIAL_SIZE, SOCIAL_TYPE, socialCard } from "@/lib/brand/social-card";

export const alt = "Every release and what changed.";
export const size = SOCIAL_SIZE;
export const contentType = SOCIAL_TYPE;

export default function OpenGraphImage() {
  return socialCard({
    art,
    headline: ["What is", "new in", "Kunai"],
    line: "Every release and what changed.",
  });
}
