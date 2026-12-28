// The words Syncplay's protocol has, read from untrusted lines
//
// One JSON object per line; one object can hold several commands. The shapes
// follow syncplay/protocols.py in github.com/Syncplay/syncplay.

import { isJsonNumber, isJsonObject, isJsonString, type JsonObject } from "@kunai/types";

export type RoomFile = { readonly name: string; readonly duration: number };

export type RoomPerson = {
  readonly name: string;
  readonly file: RoomFile | null;
  /** Null when they never said, or the server has no readiness. */
  readonly ready: boolean | null;
  /** Whether they use Kunai too: then "not ready" means their video is loading. */
  readonly kunai: boolean;
};

export type Playstate = {
  readonly position: number;
  readonly paused: boolean;
  readonly seek: boolean;
  /** Whoever caused it, or on a routine update whoever is furthest behind. */
  readonly by: string | null;
};

export type ServerWord =
  | { readonly kind: "tls"; readonly accepted: boolean }
  | {
      readonly kind: "hello";
      readonly name: string;
      readonly room: string;
      readonly motd: string;
      readonly chat: boolean;
      readonly longestMessage: number;
    }
  | { readonly kind: "people"; readonly rooms: ReadonlyMap<string, readonly RoomPerson[]> }
  | {
      readonly kind: "person";
      readonly name: string;
      readonly room: string | null;
      readonly file: RoomFile | null;
      readonly event: "joined" | "left" | null;
      readonly kunai: boolean;
    }
  | { readonly kind: "ready"; readonly name: string; readonly ready: boolean }
  | {
      readonly kind: "state";
      readonly playstate: Playstate | null;
      readonly ping: {
        /** The server's own clock, sent back untouched. */
        readonly server: number | null;
        /** Our clock, come back. */
        readonly client: number | null;
        readonly serverRtt: number;
      };
      readonly ignoring: { readonly server: number | null; readonly client: number | null };
    }
  | { readonly kind: "chat"; readonly name: string; readonly text: string }
  | { readonly kind: "error"; readonly message: string };

const FALLBACK_LONGEST_MESSAGE = 50;

const part = (from: JsonObject, key: string): JsonObject | null => {
  const value = from[key];
  return isJsonObject(value) ? value : null;
};
const text = (from: JsonObject | null, key: string): string | null => {
  const value = from?.[key];
  return isJsonString(value) ? value : null;
};
const number = (from: JsonObject | null, key: string): number | null => {
  const value = from?.[key];
  return isJsonNumber(value) ? value : null;
};

function readFile(from: JsonObject): RoomFile | null {
  const file = part(from, "file");
  const name = text(file, "name");
  return name ? { name, duration: number(file, "duration") ?? 0 } : null;
}

const usesKunai = (from: JsonObject | null): boolean =>
  (from && part(from, "features"))?.kunai === true;

function readHello(hello: JsonObject): ServerWord | null {
  const name = text(hello, "username");
  const room = text(part(hello, "room"), "name");
  if (!name || !room) return null;
  const features = part(hello, "features");
  return {
    kind: "hello",
    name,
    room,
    motd: text(hello, "motd") ?? "",
    chat: features?.chat === true,
    longestMessage: number(features, "maxChatMessageLength") ?? FALLBACK_LONGEST_MESSAGE,
  };
}

function readList(list: JsonObject): ServerWord {
  const rooms = new Map<string, RoomPerson[]>();
  for (const [room, members] of Object.entries(list)) {
    if (!isJsonObject(members)) continue;
    const people: RoomPerson[] = [];
    for (const [name, person] of Object.entries(members)) {
      if (!isJsonObject(person)) continue;
      const { isReady } = person;
      people.push({
        name,
        file: readFile(person),
        ready: isReady === true ? true : isReady === false ? false : null,
        kunai: usesKunai(person),
      });
    }
    rooms.set(room, people);
  }
  return { kind: "people", rooms };
}

function readSet(set: JsonObject): ServerWord[] {
  const found: ServerWord[] = [];
  for (const [name, person] of Object.entries(part(set, "user") ?? {})) {
    if (!isJsonObject(person)) continue;
    const event = part(person, "event");
    found.push({
      kind: "person",
      name,
      room: text(part(person, "room"), "name"),
      file: readFile(person),
      event: event?.left ? "left" : event?.joined ? "joined" : null,
      kunai: usesKunai(event),
    });
  }
  const ready = part(set, "ready");
  const who = text(ready, "username");
  if (ready && who) found.push({ kind: "ready", name: who, ready: ready.isReady === true });
  return found;
}

function readState(state: JsonObject): ServerWord {
  const play = part(state, "playstate");
  const position = number(play, "position");
  const paused = play?.paused;
  const ping = part(state, "ping");
  const ignoring = part(state, "ignoringOnTheFly");
  return {
    kind: "state",
    playstate:
      position !== null && (paused === true || paused === false)
        ? { position, paused, seek: play?.doSeek === true, by: text(play, "setBy") }
        : null,
    ping: {
      server: number(ping, "latencyCalculation"),
      client: number(ping, "clientLatencyCalculation"),
      serverRtt: number(ping, "serverRtt") ?? 0,
    },
    ignoring: { server: number(ignoring, "server"), client: number(ignoring, "client") },
  };
}

/** Everything one line says. A line that is not Syncplay says nothing. */
export function readServerLine(line: string): readonly ServerWord[] {
  let message: JsonObject;
  try {
    const parsed: unknown = JSON.parse(line);
    if (!isJsonObject(parsed)) return [];
    message = parsed;
  } catch {
    return [];
  }
  const found: ServerWord[] = [];
  for (const [command, body] of Object.entries(message)) {
    if (!isJsonObject(body)) continue;
    if (command === "TLS") {
      const answer = text(body, "startTLS");
      if (answer) found.push({ kind: "tls", accepted: answer.includes("true") });
    } else if (command === "Hello") {
      const hello = readHello(body);
      if (hello) found.push(hello);
    } else if (command === "List") {
      found.push(readList(body));
    } else if (command === "Set") {
      found.push(...readSet(body));
    } else if (command === "State") {
      found.push(readState(body));
    } else if (command === "Chat") {
      const name = text(body, "username");
      const said = text(body, "message");
      if (name && said) found.push({ kind: "chat", name, text: said });
    } else if (command === "Error") {
      found.push({ kind: "error", message: text(body, "message") ?? "" });
    }
  }
  return found;
}
