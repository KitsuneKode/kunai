// A line at a time over TCP, encrypted when the server offers it

import { connect as connectTcp, isIP, type Socket } from "node:net";
import { connect as connectTls } from "node:tls";

import type { JsonObject } from "@kunai/types";

/** More than any real line. A server that sends more is not a Syncplay server. */
const LONGEST_LINE = 262_144;
const CONNECT_TIMEOUT_MS = 10_000;

export type LineSocketEvents = {
  readonly open: () => void;
  /** The upgrade to TLS finished, with a certificate that is right for the host. */
  readonly secured: () => void;
  readonly line: (line: string) => void;
  /** Once, however it ended. `certificate` when encryption was refused by us. */
  readonly closed: (why: "lost" | "certificate") => void;
};

export type LineSocket = {
  readonly send: (message: JsonObject) => void;
  readonly secure: () => void;
  readonly close: () => void;
};

export type OpenLineSocket = (
  server: { readonly host: string; readonly port: number },
  events: LineSocketEvents,
) => LineSocket;

export const openLineSocket: OpenLineSocket = ({ host, port }, events) => {
  let ended = false;
  let rest = "";
  let decoder = new TextDecoder();

  const end = (why: "lost" | "certificate") => {
    if (ended) return;
    ended = true;
    socket.destroy();
    events.closed(why);
  };
  const read = (chunk: Uint8Array) => {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    if (rest.length > LONGEST_LINE) return end("lost");
    for (const line of lines) {
      if (ended) return;
      if (line.trim()) events.line(line);
    }
  };
  const listen = (to: Socket) => {
    to.on("data", read);
    to.on("close", () => end("lost"));
  };

  const plain = connectTcp({ host, port });
  let socket: Socket = plain;
  plain.setNoDelay(true);
  plain.setTimeout(CONNECT_TIMEOUT_MS, () => end("lost"));
  plain.on("connect", () => {
    plain.setTimeout(0);
    events.open();
  });
  plain.on("error", () => end("lost"));
  listen(plain);

  return {
    send: (message) => {
      if (!ended) socket.write(`${JSON.stringify(message)}\r\n`);
    },
    secure: () => {
      if (ended) return;
      plain.removeListener("data", read);
      // Whatever came unencrypted after the answer is not to be trusted.
      rest = "";
      decoder = new TextDecoder();
      const secure = connectTls({
        socket: plain,
        ...(isIP(host) ? { host } : { servername: host }),
      });
      socket = secure;
      let checked = false;
      secure.on("secureConnect", () => {
        checked = true;
        events.secured();
      });
      secure.on("error", () => end(checked ? "lost" : "certificate"));
      listen(secure);
    },
    close: () => {
      if (ended) return;
      ended = true;
      socket.end();
      socket.destroySoon();
    },
  };
};
