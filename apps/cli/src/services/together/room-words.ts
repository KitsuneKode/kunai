// What a room says, in one line each

import { plainText } from "@/domain/together/room";
import type { SyncplayStop } from "@/infra/syncplay/syncplay-client";
import { formatTimestamp } from "@/services/continuation/history-progress";

export type RoomLine = { readonly words: string };

type EpisodeRef = { readonly season: number; readonly episode: number };

const episode = ({ season, episode: number }: EpisodeRef) => `S${season} E${number}`;

function names(all: readonly string[]): string {
  const [first = "", second = ""] = all;
  if (all.length === 1) return first;
  if (all.length === 2) return `${first} and ${second}`;
  return `${first}, ${second} and ${all.length - 2} more`;
}

export const roomWords = {
  episode,
  names,
  alone: "Nobody else is here yet",
  lost: "Lost the room. Your video keeps playing while Kunai tries again",
  othersElsewhere: "The others are watching something else",
  inRoom: (all: readonly string[]) => `${names(all)} ${all.length === 1 ? "is" : "are"} here`,
  joined: (who: string) => `${who} joined`,
  left: (who: string) => `${who} left`,
  paused: (who: string) => `${who} paused`,
  resumed: (who: string) => `${who} pressed play`,
  ready: (who: string) => `${who} is ready`,
  waiting: (who: string) => `Waiting for ${who}`,
  jumped: (who: string, to: number) => `${who} jumped to ${formatTimestamp(to)}`,
  startedOther: (who: string, title: string) => `${who} started ${title}`,
  offer: (who: string, at: EpisodeRef) => `${who} started ${episode(at)}. You go there too`,
  lengthDiffers: (who: string, gap: number) =>
    `${who}'s copy is ${Math.abs(gap)} s ${gap > 0 ? "longer" : "shorter"}, so scenes may not line up`,
  stopped: (why: SyncplayStop): string => {
    switch (why.kind) {
      case "password":
        return "This server needs its password. Join again to type it";
      case "certificate":
        return "The server could not prove who it is, so Kunai did not join";
      case "refused":
        return `The server said no: ${plainText(why.message, 120)}`;
    }
  },
};
