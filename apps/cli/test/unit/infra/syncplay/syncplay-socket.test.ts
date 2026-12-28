import { afterEach, expect, test } from "bun:test";
import { createServer, type Server, type Socket } from "node:net";

import { openLineSocket } from "@/infra/syncplay/syncplay-socket";

let server: Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

/** A real server on this computer. Returns what the socket said until it closed. */
async function talk(serve: (to: Socket) => void, secure = false) {
  const listening = createServer((socket) => {
    socket.on("error", () => {});
    serve(socket);
  });
  server = listening;
  await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
  const address = listening.address();
  const port = address instanceof Object ? address.port : 0;
  const lines: string[] = [];
  const why = await new Promise<string>((resolve) => {
    const socket = openLineSocket(
      { host: "127.0.0.1", port },
      {
        open: () => socket.send({ hello: "é" }),
        secured: () => lines.push("secured"),
        line: (line) => {
          lines.push(line);
          if (secure) socket.secure();
        },
        closed: resolve,
      },
    );
  });
  return { lines, why };
}

test("puts lines back together, however they arrive", async () => {
  let got = "";
  const { lines, why } = await talk((socket) => {
    socket.on("data", (chunk) => {
      got += chunk.toString();
      const bytes = Buffer.from('{"a":"é"}\r\n{"b":1}\r\n{"c"');
      // Cut in the middle of the é.
      socket.write(bytes.subarray(0, 7), () => {
        socket.write(bytes.subarray(7), () => socket.end(":2}\n"));
      });
    });
  });
  expect(got).toBe('{"hello":"é"}\r\n');
  expect(lines.map((line) => line.trim())).toEqual(['{"a":"é"}', '{"b":1}', '{"c":2}']);
  expect(why).toBe("lost");
});

test("hangs up on a server that never ends its line", async () => {
  const { lines, why } = await talk((socket) => {
    socket.write("x".repeat(400_000));
  });
  expect(lines).toEqual([]);
  expect(why).toBe("lost");
});

test("does not go on when the encryption fails", async () => {
  const { lines, why } = await talk((socket) => {
    socket.once("data", () => {
      socket.write("yes\n");
      socket.once("data", () => socket.end("this is not TLS\n"));
    });
  }, true);
  expect(lines).toEqual(["yes"]);
  expect(why).toBe("certificate");
});
