import type { PhoneInside } from "@/app/serve/phone-types";

import { ask, fromBase64, scriptSide } from "./bridge";
import { openDisk } from "./disk";
import { answerWith } from "./globals";
import { openSqlite } from "./stand-ins/sqlite";

// The two fallback players are never needed for a native stream. Keep
// their signed source compressed until requested, even on a cold launch.
function lazy<T>(id: string) {
  let loaded: Promise<T> | undefined;
  async function load(): Promise<T> {
    const source = await unpack(id);
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    try {
      return await import(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return () => (loaded ??= load());
}
const file = lazy<typeof import("./plain-file")>("file-player");
const inside: PhoneInside = {
  player: lazy<typeof import("hls.js")>("hls-player"),
  playFile: async (...given) => (await file()).playFile(...given),
  openOutside: (address) => ask({ open: address }).then(() => undefined),
  exportFile: (filename, content) =>
    ask({ exportFile: { filename, content } }).then((answer) => answer.status === 200),
  pickFile: () =>
    ask({ pickFile: true }).then((answer) =>
      answer.status === 200 ? new TextDecoder().decode(answer.bytes) : null,
    ),
};

/** The script around the page calls these by name. */
Object.assign(window, { kunai: scriptSide });
Object.assign(window.KunaiInside, inside);

async function unpack(id: string): Promise<Uint8Array<ArrayBuffer>> {
  const held = document.getElementById(id);
  const bytes = fromBase64(held?.textContent ?? "");
  held?.remove();
  // Keep SQLite compressed in the single-file page, inflate alongside the disk reads.
  const data = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(data).arrayBuffer());
}

async function boot() {
  await Promise.all([openDisk(), unpack("sqlite").then(openSqlite)]);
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
  dispatchEvent(new Event("kunai:attached"));
  await ready;
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  const tabs = document.getElementById("tabs");
  if (tabs) tabs.hidden = true;
  const view = document.getElementById("view");
  if (view)
    view.textContent = `Kunai could not start. ${error instanceof Error ? error.message : ""}`;
}
