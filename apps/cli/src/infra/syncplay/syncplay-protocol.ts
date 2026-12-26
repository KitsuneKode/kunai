// One conversation with a Syncplay server, without the socket
//
// Lines go in, lines to send and news come out. The rules follow
// syncplay/protocols.py: the server asks for our state every second, and
// whoever changes something is deaf to the other side until it answers
// ("ignoringOnTheFly"), so two changes that cross never fight.

import type { JsonObject } from "@kunai/types";

import {
  readServerLine,
  type Playstate,
  type RoomFile,
  type RoomPerson,
  type ServerWord,
} from "./syncplay-messages";
import { createSyncplayPing } from "./syncplay-ping";

/** The protocol version spoken here. Servers compare it as numbers. */
const PROTOCOL_VERSION = "1.7.6";
/** Kept for servers from before `realversion`, as Syncplay itself does. */
const LEGACY_VERSION = "1.2.255";

export type LocalState = { readonly position: number; readonly paused: boolean };

export type SyncplayNews =
  | { readonly kind: "secure" }
  /** An old server took the TLS question for a mistake: connect again without it. */
  | { readonly kind: "no-tls" }
  | {
      readonly kind: "welcome";
      /** What the server calls us; it adds to a name that is taken. */
      readonly name: string;
      readonly motd: string;
      readonly chat: boolean;
      readonly longestMessage: number;
    }
  | { readonly kind: "people"; readonly people: readonly RoomPerson[] }
  | {
      readonly kind: "person";
      readonly name: string;
      readonly event: "joined" | "left" | null;
      readonly file: RoomFile | null;
      readonly kunai: boolean;
    }
  | { readonly kind: "ready"; readonly name: string; readonly ready: boolean }
  | { readonly kind: "state"; readonly state: Playstate; readonly age: number }
  | { readonly kind: "chat"; readonly name: string; readonly text: string }
  | { readonly kind: "refused"; readonly message: string };

export type SyncplayProtocolOptions = {
  readonly name: string;
  readonly room: string;
  /** Already hashed the way Syncplay does. */
  readonly password?: string;
  /** Seconds since 1970, the clock the ping uses. */
  readonly seconds: () => number;
  readonly send: (message: JsonObject) => void;
  readonly news: (news: SyncplayNews) => void;
  /** Where the video here is, or should be. Null while there is nothing to say. */
  readonly local: () => LocalState | null;
};

export function createSyncplayProtocol(options: SyncplayProtocolOptions) {
  const { send, news, seconds } = options;
  const ping = createSyncplayPing(seconds);
  /** What the server calls us, once it let us in. */
  let me: string | null = null;
  /** Changes of ours the server has not answered yet. */
  let ours = 0;
  /** A forced change of the server's that our next state answers. */
  let theirs = 0;
  /** A change made while an earlier one was still under way. */
  let queued: { readonly seek: boolean } | null = null;

  const hello = () => {
    const { name, room, password } = options;
    send({
      Hello: {
        username: name,
        ...(password ? { password } : null),
        room: { name: room },
        version: LEGACY_VERSION,
        realversion: PROTOCOL_VERSION,
        features: {
          sharedPlaylists: false,
          chat: true,
          uiMode: "CLI",
          featureList: true,
          readiness: true,
          managedRooms: false,
          persistentRooms: true,
          kunai: true,
        },
      },
    });
  };

  const sendState = (change: { readonly seek: boolean } | null, serverClock: number | null) => {
    const local = options.local();
    const heard = ours === 0 || theirs !== 0;
    if (change) ours += 1;
    send({
      State: {
        ...(heard && local
          ? {
              playstate: {
                position: local.position,
                paused: local.paused,
                ...(change?.seek ? { doSeek: true } : null),
              },
            }
          : null),
        ping: {
          ...(serverClock ? { latencyCalculation: serverClock } : null),
          clientLatencyCalculation: seconds(),
          clientRtt: ping.trip(),
        },
        ...(ours || theirs
          ? {
              ignoringOnTheFly: {
                ...(theirs ? { server: theirs } : null),
                ...(ours ? { client: ours } : null),
              },
            }
          : null),
      },
    });
    theirs = 0;
  };

  const onState = (word: Extract<ServerWord, { kind: "state" }>) => {
    const { ignoring, playstate } = word;
    if (word.ping.client !== null) ping.heard(word.ping.client, word.ping.serverRtt);
    if (ignoring.server !== null) {
      theirs = ignoring.server;
      ours = 0;
      // Someone else won, so what we were about to say is about a moment that
      // is gone. Our own change comes back this way too, and settles nothing.
      if (playstate?.by !== me) queued = null;
    } else if (ignoring.client !== null && ignoring.client === ours) {
      ours = 0;
    }
    if (queued && ours === 0) {
      const change = queued;
      queued = null;
      sendState(change, word.ping.server);
      return;
    }
    if (playstate && ours === 0) news({ kind: "state", state: playstate, age: ping.delay() });
    sendState(null, word.ping.server);
  };

  const onWord = (word: ServerWord): void => {
    switch (word.kind) {
      case "tls":
        if (me !== null) return;
        if (word.accepted) news({ kind: "secure" });
        else hello();
        return;
      case "hello":
        me = word.name;
        news({
          kind: "welcome",
          name: word.name,
          motd: word.motd,
          chat: word.chat,
          longestMessage: word.longestMessage,
        });
        send({ List: null });
        return;
      case "people":
        // A private server can list every room it has.
        news({ kind: "people", people: word.rooms.get(options.room) ?? [] });
        return;
      case "person": {
        const elsewhere = word.room !== null && word.room !== options.room;
        news({
          kind: "person",
          name: word.name,
          event: elsewhere ? "left" : word.event,
          file: word.file,
          kunai: word.kunai,
        });
        return;
      }
      case "ready":
        news({ kind: "ready", name: word.name, ready: word.ready });
        return;
      case "state":
        if (me !== null) onState(word);
        return;
      case "chat":
        news({ kind: "chat", name: word.name, text: word.text });
        return;
      case "error":
        news(
          me === null && word.message.includes("startTLS")
            ? { kind: "no-tls" }
            : { kind: "refused", message: word.message },
        );
        return;
    }
  };

  return {
    /** The socket is open. Asks for encryption first, unless it is known to have none. */
    start(tls: boolean): void {
      if (tls) send({ TLS: { startTLS: "send" } });
      else hello();
    },
    /** The socket is encrypted now. */
    secured: hello,
    receive(line: string): void {
      for (const word of readServerLine(line)) onWord(word);
    },
    /** The person here paused, resumed or jumped. */
    changed(seek: boolean): void {
      if (me === null) return;
      if (ours > 0) queued = { seek: seek || queued?.seek === true };
      else sendState({ seek }, null);
    },
    file(file: RoomFile): void {
      // Size 0 is Syncplay's "not known", which matches any size.
      if (me !== null)
        send({ Set: { file: { name: file.name, duration: file.duration, size: 0 } } });
    },
    ready(isReady: boolean): void {
      if (me !== null) send({ Set: { ready: { isReady, manuallyInitiated: false } } });
    },
    chat(message: string): void {
      if (me !== null) send({ Chat: message });
    },
  };
}
