import art from "@/lib/brand/social-art/home.json";
import { SOCIAL_SIZE, SOCIAL_TYPE, socialCard } from "@/lib/brand/social-card";

export const alt = "Kunai: watch films, series, anime and YouTube from your terminal";
export const size = SOCIAL_SIZE;
export const contentType = SOCIAL_TYPE;

export default function OpenGraphImage() {
  return socialCard({
    art,
    headline: ["Watch it", "from your", "terminal"],
    line: "Films, series, anime and YouTube, played in mpv or VLC.",
  });
}
