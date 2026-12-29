import { brotliDecompressSync } from "node:zlib";

import type { BunFile } from "bun";
import streamPlayer from "hls.js/dist/hls.min.mjs" with { type: "file" };

import {
  BAD_REQUEST,
  createPhoneAnswers,
  json,
  type PhoneAnswersDeps,
  refuse,
  SAFE_HEADERS,
  text,
} from "./phone-answers";
import { readJsonBody } from "./phone-body";
import { ELSEWHERE } from "./phone-elsewhere";
import {
  isHomeAddress,
  isLoopbackAddress,
  isOwnRequest,
  type PairAttempt,
  type PhoneGate,
} from "./phone-gate";
import type { PhonePlayback } from "./phone-playback";
// oxlint-disable-next-line import/default -- imported as text
import pageScript from "./web/app.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageBackup from "./web/backup.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageCalendar from "./web/calendar.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageCards from "./web/cards.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageControls from "./web/controls.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageDownloads from "./web/downloads.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageElsewhere from "./web/elsewhere.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageEpisodes from "./web/episodes.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageFilters from "./web/filters.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageFollowing from "./web/following.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageKeys from "./web/keys.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageLayers from "./web/layers.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageMedia from "./web/media.js" with { type: "text" };
import { pageHtml, phoneStyle } from "./web/page";
// oxlint-disable-next-line import/default -- imported as text
import pageParts from "./web/parts.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pagePlaces from "./web/places.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pagePlayer from "./web/player.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageSearch from "./web/search.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageSettings from "./web/settings.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageShelf from "./web/shelf.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageSleep from "./web/sleep.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageSources from "./web/sources.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageStates from "./web/states.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageStats from "./web/stats.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageSteady from "./web/steady.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageStream from "./web/stream.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageSync from "./web/sync.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageTalk from "./web/talk.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageTitle from "./web/title.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageUpdates from "./web/updates.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageUpnext from "./web/upnext.js" with { type: "text" };

import pageStyle from "./web/style.css" with { type: "text" };

const MAX_BODY_BYTES = 8 * 1_024;
const MAX_BACKUP_BODY_BYTES = 4 * 1_024 * 1_024;
const LARGE_BODY_PATHS = new Set(["/api/library/import", "/api/library/import/preview"]);

/**
 * The page may load its own files and posters, and show one other player in a closed frame.
 * It runs nothing else and sits in no frame itself.
 */
const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' https: data:",
  // `blob:` is a stream the page puts together itself.
  "media-src 'self' blob:",
  "connect-src 'self'",
  `frame-src ${ELSEWHERE}`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const PAGE_HEADERS = { ...SAFE_HEADERS, "content-security-policy": PAGE_POLICY } as const;

/** Development imports are plain text. Release builds pack only the two browser entry points. */
export function unpackPage(assetText: string): string {
  if (!assetText.startsWith("br:")) return assetText;
  return brotliDecompressSync(Buffer.from(assetText.slice(3), "base64")).toString("utf8");
}

const PAGE_SCRIPTS: ReadonlyMap<string, string> = new Map([
  ["/media.js", pageMedia],
  ["/layers.js", pageLayers],
  ["/controls.js", pageControls],
  ["/downloads.js", pageDownloads],
  ["/parts.js", pageParts],
  ["/cards.js", pageCards],
  ["/backup.js", pageBackup],
  ["/calendar.js", pageCalendar],
  ["/elsewhere.js", pageElsewhere],
  ["/episodes.js", pageEpisodes],
  ["/filters.js", pageFilters],
  ["/keys.js", pageKeys],
  ["/following.js", pageFollowing],
  ["/places.js", pagePlaces],
  ["/search.js", pageSearch],
  ["/settings.js", pageSettings],
  ["/shelf.js", pageShelf],
  ["/sleep.js", pageSleep],
  ["/sources.js", pageSources],
  ["/title.js", pageTitle],
  ["/player.js", pagePlayer],
  ["/states.js", pageStates],
  ["/stats.js", pageStats],
  ["/steady.js", pageSteady],
  ["/stream.js", pageStream],
  ["/sync.js", pageSync],
  ["/talk.js", pageTalk],
  ["/updates.js", pageUpdates],
  ["/upnext.js", pageUpnext],
]);

export type PhoneServer = { readonly port: number; readonly stop: () => Promise<void> };

/** Answers one request. Kept apart from the ports so tests can call it. */
export function createPhoneHandler(
  deps: PhoneAnswersDeps & {
    readonly gate: PhoneGate;
    readonly hosts: ReadonlySet<string>;
    readonly playback: Pick<PhonePlayback, "media">;
    readonly closing: AbortSignal;
    readonly onError?: (message: string) => void;
  },
): (request: Request, peer: string | undefined) => Promise<Response> {
  const { gate, playback } = deps;
  const answers = createPhoneAnswers(deps);
  const scriptBundle = unpackPage(pageScript);
  const style = phoneStyle(unpackPage(pageStyle));

  async function answer(request: Request, peer: string): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === "GET") {
      if (pathname === "/") return asset(pageHtml, "text/html");
      const script = pathname === "/app.js" ? scriptBundle : PAGE_SCRIPTS.get(pathname);
      if (script) return asset(script, "text/javascript");
      if (pathname === "/hls.js") return streamPlayerScript();
      if (pathname === "/style.css") return asset(style, "text/css");
      if (pathname.startsWith("/g/")) {
        // A source that answers with a web page must not get to run it as this one.
        const media = await playback.media(request);
        media.headers.set("content-security-policy", "sandbox; default-src 'none'");
        return media;
      }
    }
    const maxBytes = LARGE_BODY_PATHS.has(pathname) ? MAX_BACKUP_BODY_BYTES : MAX_BODY_BYTES;
    const signal = AbortSignal.any([request.signal, deps.closing]);
    const read = await readJsonBody(request, maxBytes, signal);
    if (!read.ok) {
      if (read.reason === "aborted") return refuse("Stopped.", 499);
      return read.reason === "too-large"
        ? refuse("That file is too large.", 413)
        : refuse(BAD_REQUEST, 400);
    }
    const { body } = read;
    if (request.method === "POST" && pathname === "/api/pair")
      return pair({ secret: text(body.secret), code: text(body.code) });

    const device = gate.deviceOf(request);
    if (!device) return refuse("Connect this phone first.", 401, { pair: true });
    return answers(request, body, device, signal, { isLocal: isLoopbackAddress(peer) });
  }

  function pair(attempt: PairAttempt): Response {
    const result = gate.pair(attempt);
    if (result.ok) return json({ paired: true }, 200, { "set-cookie": gate.cookie(result.token) });
    if (result.reason === "locked")
      return refuse(
        "Too many wrong codes. Stop kunai serve and start it again for a new one.",
        429,
        {
          pair: true,
          locked: true,
        },
      );
    const left = result.triesLeft === 1 ? "1 try left" : `${result.triesLeft} tries left`;
    return refuse(
      attempt.code
        ? `That is not the code. ${left}.`
        : "This link is from an earlier run. Type the code instead.",
      403,
      { pair: true },
    );
  }

  return async (request, peer) => {
    // A router that forwards this port must not open the page to the internet.
    if (!peer || !isHomeAddress(peer)) return refuse("Not allowed.", 403);
    if (!isOwnRequest(request, deps.hosts)) return refuse("Not allowed.", 403);
    try {
      return await answer(request, peer);
    } catch (error) {
      if (request.signal.aborted || deps.closing.aborted) return refuse("Stopped.", 499);
      deps.onError?.(error instanceof Error ? error.message : String(error));
      return refuse("That did not work. Try again.", 502);
    }
  };
}

/** The build squeezes this one, see `phonePagePlugin`. */
function streamPlayerScript(): Response {
  const answer = asset(Bun.file(streamPlayer), "text/javascript");
  if (streamPlayer.endsWith(".gz")) answer.headers.set("content-encoding", "gzip");
  return answer;
}

function asset(content: string | BunFile, type: string): Response {
  return new Response(content, {
    headers: { ...PAGE_HEADERS, "content-type": `${type}; charset=utf-8` },
  });
}

/** Opens the same port on each address, and on nothing else. */
export function listenForPhones(input: {
  readonly addresses: readonly [string, ...string[]];
  readonly port: number;
  readonly handler: (request: Request, peer: string | undefined) => Promise<Response>;
}): PhoneServer {
  const open = (hostname: string, port: number) =>
    Bun.serve({
      hostname,
      port,
      maxRequestBodySize: MAX_BACKUP_BODY_BYTES,
      // Finding a stream can take most of a minute without a byte to show for it.
      idleTimeout: 120,
      fetch: (request, server) => input.handler(request, server.requestIP(request)?.address),
    });
  const [first, ...rest] = input.addresses;
  const servers = [open(first, input.port)];
  const port = servers[0]?.port ?? input.port;
  try {
    for (const address of rest) servers.push(open(address, port));
  } catch (error) {
    for (const server of servers) void server.stop(true);
    throw error;
  }
  return {
    port,
    stop: async () => {
      await Promise.all(servers.map((server) => server.stop(true)));
    },
  };
}
