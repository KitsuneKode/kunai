import { KUNAI_WEB_SHARE_ORIGIN } from "@kunai/types";

/**
 * Kunai's own pictures on the Discord card, served by the website.
 *
 * They are addresses and not names of pictures uploaded to a Discord
 * application, so they also show for someone who sets their own application id.
 * Discord fetches them itself; Kunai never does.
 */
const art = (name: string) => `${KUNAI_WEB_SHARE_ORIGIN}/brand/discord/${name}.jpg`;

const WATCHING = art("watching");
const PAUSED = art("paused");
const WATCHING_BADGE = art("watching-badge");
const PAUSED_BADGE = art("paused-badge");

/** The whole picture, for when there is no poster to show or none may be shown. */
export function discordOwnArt(paused: boolean): string {
  return paused ? PAUSED : WATCHING;
}

/** The small round picture on a poster's corner: Kanna watching, or asleep when paused. */
export function discordBadge(paused: boolean): {
  readonly small_image: string;
  readonly small_text: string;
} {
  return paused
    ? { small_image: PAUSED_BADGE, small_text: "Paused" }
    : { small_image: WATCHING_BADGE, small_text: "Watching with Kunai" };
}
