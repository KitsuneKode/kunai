import type { PhoneInside } from "@/app/serve/phone-types";

import { ask, fromBase64, scriptSide } from "./bridge";
import { openDisk } from "./disk";
import { answerWith } from "./globals";
import { openSqlite } from "./stand-ins/sqlite";

const inside: PhoneInside = {
  player: () => import("hls.js"),
  playFile: async (...given) => (await import("./plain-file")).playFile(...given),
  openOutside: (address) => ask({ open: address }).then(() => undefined),
  exportFile: (filename, content) =>
    ask({ exportFile: { filename, content } }).then((answer) => answer.status === 200),
  pickFile: () =>
    ask({ pickFile: true }).then((answer) =>
      answer.status === 200 ? new TextDecoder().decode(answer.bytes) : null,
    ),
};

/** The script around the page calls these by name. */
Object.assign(window, { kunai: scriptSide, KunaiInside: inside });

async function wasm(): Promise<Uint8Array<ArrayBuffer>> {
  const held = document.getElementById("sqlite");
  const bytes = fromBase64(held?.textContent ?? "");
  held?.remove();
  // Keep SQLite compressed in the single-file page, inflate alongside the disk reads.
  const data = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(data).arrayBuffer());
}

async function boot() {
  await Promise.all([openDisk(), wasm().then(openSqlite)]);
  performance.mark("files");
  const { startKunai } = await import("./kunai");
  performance.mark("code");
  const answer = await startKunai();
  performance.mark("kunai");
  return answer;
}

try {
  // Cached rows and navigation need no database. Gate requests, not the first
  // frame, on Scriptable reading the library and SQLite opening it.
  const ready = boot();
  answerWith(async (request) => {
    const answer = await ready;
    request.signal.throwIfAborted();
    return answer(request);
  });
  await Promise.all([ready, import("@/app/serve/web/app.js")]);
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  const tabs = document.getElementById("tabs");
  if (tabs) tabs.hidden = true;
  const view = document.getElementById("view");
  if (view)
    view.textContent = `Kunai could not start. ${error instanceof Error ? error.message : ""}`;
}
