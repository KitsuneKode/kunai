import { SOCIAL_SIZE, socialCard } from "@/lib/brand/social-card";

export const alt = "Kunai: type a title, watch it in mpv";
export const size = SOCIAL_SIZE;
export const contentType = "image/png";

export default function OpenGraphImage() {
  return socialCard({
    headline: ["Type a title,", "watch it in mpv"],
    line: "Anime, films, series and YouTube, from your terminal.",
  });
}
