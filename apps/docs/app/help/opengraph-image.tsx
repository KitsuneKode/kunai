import art from "@/lib/brand/social-art/docs.json";
import { SOCIAL_SIZE, SOCIAL_TYPE, socialCard } from "@/lib/brand/social-card";

export const alt = "Kunai help: what to press when a title will not play.";
export const size = SOCIAL_SIZE;
export const contentType = SOCIAL_TYPE;

export default function OpenGraphImage() {
  return socialCard({
    art,
    headline: ["What went", "wrong?"],
    line: "Kunai help: what to press when a title will not play.",
  });
}
