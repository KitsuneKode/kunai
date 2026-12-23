import art from "@/lib/brand/social-art/home.json";
import { SOCIAL_SIZE, SOCIAL_TYPE, socialCard } from "@/lib/brand/social-card";

export const alt = "Kunai: type a title, watch it in mpv";
export const size = SOCIAL_SIZE;
export const contentType = SOCIAL_TYPE;

export default function OpenGraphImage() {
  return socialCard({
    art,
    headline: ["Type a title,", "watch it", "in mpv"],
    line: "Anime, films, series and YouTube, from your terminal.",
  });
}
