// A room that survives a bad connection
//
// The video never depends on this. When the connection goes, everyone keeps
// watching, and it comes back by itself, asking less and less often.

import { createHash } from "node:crypto";

import type { RoomFile } from "./syncplay-messages";
import { createSyncplayProtocol, type LocalState, type SyncplayNews } from "./syncplay-protocol";
import { openLineSocket, type LineSocket, type OpenLineSocket } from "./syncplay-socket";

/** The server speaks every second. Silence this long means the line is dead. */
const SILENCE_MS = 12_500;
const FIRST_RETRY_MS = 1_000;
const LONGEST_RETRY_MS = 30_000;

export type SyncplayStop =
  /** The server wants a password, or another one. */
  | { readonly kind: "password" }
  /** Its certificate is not right for its name. */
  | { readonly kind: "certificate" }
  | { readonly kind: "refused"; readonly message: string };

type RoomNews = Exclude<SyncplayNews, { kind: "secure" | "no-tls" | "refused" }>;

export type SyncplayClientEvents = {
  readonly news: (news: RoomNews) => void;
  /** Connected and let in. */
  readonly up: (connection: { readonly encrypted: boolean }) => void;
  /** Not connected. It tries again by itself. */
  readonly down: () => void;
  /** Trying again would not help. */
  readonly stopped: (why: SyncplayStop) => void;
  readonly local: () => LocalState | null;
};

export type SyncplayClient = {
  readonly changed: (seek: boolean) => void;
  readonly file: (file: RoomFile) => void;
  readonly ready: (isReady: boolean) => void;
  readonly chat: (message: string) => void;
  readonly leave: () => void;
};

/** Run once after a delay. Returns how to call it off. */
export type Later = (run: () => void, ms: number) => () => void;

export type SyncplayClientOptions = {
  readonly server: { readonly host: string; readonly port: number };
  readonly name: string;
  readonly room: string;
  readonly password?: string;
  readonly events: SyncplayClientEvents;
  readonly open?: OpenLineSocket;
  readonly now?: () => number;
  readonly later?: Later;
};

const unrefTimeout: Later = (run, ms) => {
  const timer = setTimeout(run, ms);
  timer.unref();
  return () => clearTimeout(timer);
};

/** Servers keep and compare the MD5 of the password, so that is what is sent. */
const passwordHash = (password: string) => createHash("md5").update(password).digest("hex");

export function joinSyncplayRoom(options: SyncplayClientOptions): SyncplayClient {
  const { events, server } = options;
  const open = options.open ?? openLineSocket;
  const now = options.now ?? Date.now;
  const later = options.later ?? unrefTimeout;
  const password = options.password ? passwordHash(options.password) : undefined;

  type Attempt = {
    readonly protocol: ReturnType<typeof createSyncplayProtocol>;
    readonly socket: LineSocket;
  };
  let current: Attempt | null = null;
  let over = false;
  let tls = true;
  let retryMs = FIRST_RETRY_MS;
  let callOffRetry = () => {};
  let callOffSilence = () => {};

  const finish = () => {
    over = true;
    callOffRetry();
    callOffSilence();
    current?.socket.close();
    current = null;
  };
  const stop = (why: SyncplayStop) => {
    if (over) return;
    finish();
    events.stopped(why);
  };
  const again = (waitMs: number) => {
    if (over) return;
    callOffSilence();
    current = null;
    callOffRetry = later(connect, waitMs);
  };
  const lost = () => {
    if (over) return;
    events.down();
    again(retryMs);
    retryMs = Math.min(retryMs * 2, LONGEST_RETRY_MS);
  };

  function connect(): void {
    let encrypted = false;
    let settled = false;
    const stillMine = () => !over && !settled;
    const drop = (then: () => void) => {
      if (!stillMine()) return;
      settled = true;
      socket.close();
      then();
    };
    const listenForSilence = () => {
      callOffSilence();
      callOffSilence = later(() => drop(lost), SILENCE_MS);
    };
    const socket = open(server, {
      open: () => {
        if (!stillMine()) return;
        listenForSilence();
        protocol.start(tls);
      },
      secured: () => {
        if (!stillMine()) return;
        encrypted = true;
        protocol.secured();
      },
      line: (line) => {
        if (!stillMine()) return;
        listenForSilence();
        protocol.receive(line);
      },
      closed: (why) => {
        if (!stillMine()) return;
        settled = true;
        if (why === "certificate") stop({ kind: "certificate" });
        else lost();
      },
    });
    const protocol = createSyncplayProtocol({
      name: options.name,
      room: options.room,
      password,
      seconds: () => now() / 1_000,
      send: (message) => {
        if (password && !encrypted && message.Hello) {
          stop({ kind: "refused", message: "A password requires an encrypted connection" });
          return;
        }
        if (stillMine()) socket.send(message);
      },
      local: events.local,
      news: (news) => {
        if (!stillMine()) return;
        switch (news.kind) {
          case "secure":
            socket.secure();
            return;
          case "no-tls":
            if (password) {
              stop({ kind: "refused", message: "A password requires an encrypted connection" });
              return;
            }
            tls = false;
            drop(() => again(0));
            return;
          case "refused":
            stop(
              /password/i.test(news.message)
                ? { kind: "password" }
                : { kind: "refused", message: news.message },
            );
            return;
          case "welcome":
            retryMs = FIRST_RETRY_MS;
            events.up({ encrypted });
            events.news(news);
            return;
          default:
            events.news(news);
        }
      },
    });
    current = { protocol, socket };
  }

  connect();
  return {
    changed: (seek) => current?.protocol.changed(seek),
    file: (file) => current?.protocol.file(file),
    ready: (isReady) => current?.protocol.ready(isReady),
    chat: (message) => current?.protocol.chat(message),
    leave: finish,
  };
}
