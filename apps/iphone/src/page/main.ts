import type { PhoneInside } from "@/app/serve/phone-types";

import { ask, fromBase64, scriptSide } from "./bridge";
import { openDisk } from "./disk";
import { answerWith } from "./globals";
import { openSqlite } from "./stand-ins/sqlite";

const inside: PhoneInside = {
  player: () => import("hls.js"),
  playFile: async (...given) => (await import("./plain-file")).playFile(...given),
  openOutside: (address) => void ask({ open: address }),
};

/** The script around the page calls these by name. */
Object.assign(window, { kunai: scriptSide, KunaiInside: inside });

function wasm(): Uint8Array<ArrayBuffer> {
  const held = document.getElementById("sqlite");
  const bytes = fromBase64(held?.textContent ?? "");
  held?.remove();
  return bytes;
}

try {
  await Promise.all([openDisk(), openSqlite(wasm())]);
  performance.mark("files");
  const { startKunai } = await import("./kunai");
  performance.mark("code");
  answerWith(await startKunai());
  performance.mark("kunai");
  await import("@/app/serve/web/app.js");
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  const view = document.getElementById("view");
  if (view)
    view.textContent = `Kunai could not start. ${error instanceof Error ? error.message : ""}`;
}
