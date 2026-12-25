import type { Later } from "@/infra/syncplay/syncplay-client";
import type { LineSocketEvents, OpenLineSocket } from "@/infra/syncplay/syncplay-socket";
import type { JsonObject, JsonValue } from "@kunai/types";
import { isJsonNumber, isJsonObject, isJsonString } from "@kunai/types";

/** Time that only moves when a test says so. */
export function createFakeClock(startMs = 1_000_000) {
  let now = startMs;
  let order = 0;
  let waiting: { at: number; order: number; run: () => void }[] = [];
  const later: Later = (run, ms) => {
    const entry = { at: now + ms, order: (order += 1), run };
    waiting.push(entry);
    return () => {
      waiting = waiting.filter((other) => other !== entry);
    };
  };
  return {
    now: () => now,
    later,
    pass(seconds: number): void {
      const end = now + seconds * 1_000;
      for (;;) {
        const next = waiting
          .filter(({ at }) => at <= end)
          .sort((a, b) => a.at - b.at || a.order - b.order)[0];
        if (!next) break;
        waiting = waiting.filter((other) => other !== next);
        now = Math.max(now, next.at);
        next.run();
      }
      now = end;
    },
  };
}

type Watcher = {
  name: string;
  room: string;
  features: JsonValue;
  file: JsonValue;
  ready: boolean;
  position: number | null;
  updatedAt: number;
  /** States the client has to answer before its own count again. */
  serverIgnores: number;
  clientIgnores: number;
  clientClock: number;
  clientClockAt: number;
  send: (message: JsonObject) => void;
  drop: () => void;
};

const part = (from: JsonValue | undefined, key: string): JsonObject => {
  const value = isJsonObject(from) ? from[key] : undefined;
  return isJsonObject(value) ? value : {};
};

/**
 * A Syncplay server in memory, with the rules of `syncplay/server.py`: the room
 * is where its slowest watcher with a file is, and every pause and jump is
 * forced on everyone until they answer.
 */
export function createFakeSyncplayServer(clock: ReturnType<typeof createFakeClock>, trip = 0.05) {
  const watchers = new Set<Watcher>();
  const heard: { from: string; message: JsonObject }[] = [];
  let room = { paused: true, position: 0, at: clock.now(), by: "" };
  let reachable = true;
  let tls: "true" | "false" | "error" = "false";
  let password: string | null = null;

  const age = (at: number) => (room.paused ? 0 : (clock.now() - at) / 1_000);
  const watcherAt = (watcher: Watcher) => (watcher.position ?? 0) + age(watcher.updatedAt);
  const roomAt = () => {
    const slowest = [...watchers]
      .filter(({ file, position }) => file !== null && position !== null)
      .sort((a, b) => watcherAt(a) - watcherAt(b))[0];
    if (slowest && clock.now() - room.at > 1_000) {
      room = { ...room, position: watcherAt(slowest), at: clock.now(), by: slowest.name };
    }
    return room.position + age(room.at);
  };
  const state = (to: Watcher, position: number, seek: boolean, forced: boolean) => {
    if (forced) to.serverIgnores += 1;
    const ignoring = {
      ...(to.serverIgnores ? { server: to.serverIgnores } : null),
      ...(to.clientIgnores ? { client: to.clientIgnores } : null),
    };
    to.clientIgnores = 0;
    if (to.serverIgnores && !forced) return;
    to.send({
      State: {
        playstate: { position, paused: room.paused, doSeek: seek, setBy: room.by || null },
        ping: {
          latencyCalculation: clock.now() / 1_000,
          serverRtt: trip * 2,
          ...(to.clientClock
            ? {
                clientLatencyCalculation: to.clientClock + (clock.now() - to.clientClockAt) / 1_000,
              }
            : null),
        },
        ...(Object.keys(ignoring).length > 0 ? { ignoringOnTheFly: ignoring } : null),
      },
    });
    to.clientClock = 0;
  };
  const tell = (room: string, message: JsonObject) => {
    for (const watcher of watchers) if (watcher.room === room) watcher.send(message);
  };

  const onState = (from: Watcher, body: JsonObject) => {
    const ignoring = part(body, "ignoringOnTheFly");
    if (ignoring.server === from.serverIgnores) from.serverIgnores = 0;
    if (isJsonNumber(ignoring.client)) from.clientIgnores = ignoring.client;
    const sent = part(body, "ping").clientLatencyCalculation;
    if (isJsonNumber(sent)) {
      from.clientClock = sent;
      from.clientClockAt = clock.now();
    }
    if (from.serverIgnores) return;
    const play = part(body, "playstate");
    from.updatedAt = clock.now();
    const turned = play.paused !== undefined && play.paused !== room.paused;
    if (turned)
      room = { ...room, position: roomAt(), at: clock.now(), paused: play.paused === true };
    if (isJsonNumber(play.position)) from.position = play.position + (room.paused ? 0 : trip);
    if (!turned && play.doSeek !== true) return;
    const position = watcherAt(from);
    room = { ...room, position, at: clock.now(), by: from.name };
    for (const watcher of watchers) {
      watcher.position = position;
      watcher.updatedAt = clock.now();
      state(watcher, position, play.doSeek === true, true);
    }
  };

  const open: OpenLineSocket = (_server, events) => {
    let live = true;
    let watcher: Watcher | null = null;
    const arrive = (act: (to: LineSocketEvents) => void) =>
      clock.later(() => live && act(events), trip * 1_000);
    const send = (message: JsonObject) => arrive((to) => to.line(JSON.stringify(message)));
    const drop = () => {
      if (!live) return;
      live = false;
      if (watcher && watchers.delete(watcher)) {
        tell(watcher.room, {
          Set: {
            user: { [watcher.name]: { room: { name: watcher.room }, event: { left: true } } },
          },
        });
      }
    };
    const onMessage = (message: JsonObject) => {
      heard.push({ from: watcher?.name ?? "", message });
      if (isJsonObject(message.TLS)) {
        if (tls === "error") send({ Error: { message: "Unknown command startTLS" } });
        else send({ TLS: { startTLS: tls } });
      }
      if (isJsonObject(message.Hello)) {
        const hello = message.Hello;
        if (password !== null && hello.password !== password) {
          send({ Error: { message: "Wrong password supplied" } });
          return;
        }
        let name = isJsonString(hello.username) ? hello.username : "";
        while ([...watchers].some((other) => other.name === name)) name += "_";
        const where = part(hello, "room").name;
        watcher = {
          name,
          room: isJsonString(where) ? where : "",
          features: hello.features ?? null,
          file: null,
          ready: false,
          position: watchers.size > 0 ? roomAt() : null,
          updatedAt: clock.now(),
          serverIgnores: 0,
          clientIgnores: 0,
          clientClock: 0,
          clientClockAt: 0,
          send,
          drop: () => {
            drop();
            events.closed("lost");
          },
        };
        const mine = watcher;
        send({
          Hello: {
            username: name,
            room: { name: mine.room },
            motd: "",
            features: { chat: true, maxChatMessageLength: 150 },
          },
        });
        tell(mine.room, {
          Set: {
            user: {
              [name]: {
                room: { name: mine.room },
                event: { joined: true, features: mine.features },
              },
            },
          },
        });
        watchers.add(mine);
        const every = () => {
          if (!live) return;
          state(mine, roomAt(), false, false);
          clock.later(every, 1_000);
        };
        every();
      }
      if (!watcher) return;
      if ("List" in message) {
        const people: Record<string, JsonObject> = {};
        for (const one of watchers) {
          if (one.room !== watcher.room) continue;
          people[one.name] = { file: one.file ?? {}, isReady: one.ready, features: one.features };
        }
        send({ List: { [watcher.room]: people } });
      }
      if (isJsonObject(message.Set)) {
        const { file, ready } = message.Set;
        if (file !== undefined) {
          watcher.file = file;
          tell(watcher.room, {
            Set: { user: { [watcher.name]: { room: { name: watcher.room }, file } } },
          });
        }
        if (isJsonObject(ready)) {
          watcher.ready = ready.isReady === true;
          tell(watcher.room, {
            Set: { ready: { username: watcher.name, isReady: watcher.ready } },
          });
        }
      }
      if (isJsonString(message.Chat)) {
        tell(watcher.room, { Chat: { username: watcher.name, message: message.Chat } });
      }
      if (isJsonObject(message.State)) onState(watcher, message.State);
    };
    if (!reachable) {
      arrive((to) => to.closed("lost"));
    } else {
      arrive((to) => to.open());
    }
    return {
      send: (message) => {
        if (!live) return;
        const copy: JsonObject = JSON.parse(JSON.stringify(message));
        clock.later(() => live && onMessage(copy), trip * 1_000);
      },
      secure: () => arrive((to) => to.secured()),
      // What was sent before closing still gets there.
      close: () => clock.later(drop, trip * 1_000 + 1),
    };
  };

  return {
    open,
    heard,
    room: () => ({ paused: room.paused, position: roomAt() }),
    names: () => [...watchers].map(({ name }) => name),
    set tls(value: typeof tls) {
      tls = value;
    },
    set password(value: string | null) {
      password = value;
    },
    /** Every connection breaks, and new ones fail until `back`. */
    vanish(): void {
      reachable = false;
      for (const watcher of watchers) watcher.drop();
    },
    back(): void {
      reachable = true;
    },
  };
}
