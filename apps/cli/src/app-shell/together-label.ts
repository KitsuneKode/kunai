import type { RoomMember, RoomState } from "@/services/together/watch-together";

const person = ({ name, me, doing, file }: RoomMember): string => {
  const who = me ? `${name} (you)` : name;
  if (doing === "loading") return `${who} loading`;
  if (doing === "nothing") return `${who} choosing`;
  return doing === "elsewhere" && file ? `${who} on ${file}` : who;
};

/** Everyone in the room and what they are doing, on one line. */
export const describePeople = (people: readonly RoomMember[]) => people.map(person).join(", ");

/** The "Together" line: what needs an answer, else what just happened, else who is here. */
export function togetherLabel(room: RoomState | null): string | null {
  if (!room) return null;
  const { offer, line, connection, people } = room;
  if (offer) {
    const { who, season, episode, secondsLeft } = offer;
    return `${who} started S${season} E${episode}. You go too in ${secondsLeft} s, y to stay`;
  }
  if (line) return line.words;
  if (connection !== "on") {
    return connection === "joining" ? "Joining the room" : "Reconnecting to the room";
  }
  return people.length > 1 ? describePeople(people) : "Waiting for someone to join";
}
