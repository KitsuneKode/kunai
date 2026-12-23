import { SOCIAL_SIZE, socialCard } from "@/lib/brand/social-card";

export const alt = "Kunai help: what to press when a title will not play.";
export const size = SOCIAL_SIZE;
export const contentType = "image/png";

export default function OpenGraphImage() {
  return socialCard({
    headline: ["What went", "wrong?"],
    line: "Kunai help: what to press when a title will not play.",
  });
}
