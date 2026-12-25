import {
  isJsonNumber,
  isJsonObject,
  isJsonString,
  type JsonObject,
  type LooseJsonValue,
} from "@kunai/types";
import type { BunFile } from "bun";
import streamPlayer from "hls.js/dist/hls.min.mjs" with { type: "file" };

import { isHomeAddress, isOwnRequest, type PairAttempt, type PhoneGate } from "./phone-gate";
import type { PhoneLibrary } from "./phone-library";
import type { PhonePlayback } from "./phone-playback";
import type {
  PhoneEpisode,
  PhoneError,
  PhoneHome,
  PhoneLane,
  PhonePlay,
  PhoneProgress,
  PhoneSearch,
  PhoneTitle,
} from "./phone-types";
// oxlint-disable-next-line import/default -- imported as text
import pageScript from "./web/app.js" with { type: "text" };
import { pageHtml } from "./web/page";
// oxlint-disable-next-line import/default -- imported as text
import pageParts from "./web/parts.js" with { type: "text" };
// oxlint-disable-next-line import/default -- imported as text
import pageStream from "./web/stream.js" with { type: "text" };

import pageStyle from "./web/style.css" with { type: "text" };

const MAX_BODY_BYTES = 8 * 1_024;
const MAX_QUERY = 200;

/** The page may load its own files and posters. It runs nothing else and sits in no frame. */
const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' https: data:",
  // `blob:` is a stream the page puts together itself.
  "media-src 'self' blob:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const SAFE_HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": PAGE_POLICY,
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
} as const;

export type PhoneServer = { readonly port: number; readonly stop: () => Promise<void> };

/** Everything the server can answer with. */
type Answer =
  | PhoneHome
  | PhoneSearch
  | PhoneTitle
  | PhonePlay
  | PhoneError
  | { readonly episodes: readonly PhoneEpisode[] }
  | { readonly finished: boolean }
  | { readonly paired: true };

const text = (value: LooseJsonValue | undefined): string | undefined =>
  isJsonString(value) && value.length <= 300 ? value : undefined;
const count = (value: LooseJsonValue | undefined, least: number): number | undefined =>
  isJsonNumber(value) && value >= least ? value : undefined;
const whole = (value: LooseJsonValue | undefined, least: number): number | undefined =>
  Number.isInteger(value) ? count(value, least) : undefined;

const STATES = ["playing", "paused", "seeked", "ended", "stopped"] as const;

export function readProgress(body: JsonObject): PhoneProgress | null {
  const session = text(body.session);
  const position = count(body.position, 0);
  const duration = count(body.duration, 0);
  const state = STATES.find((name) => name === body.state);
  const order = whole(body.order, 1);
  if (!session || position === undefined || duration === undefined || !state || !order) return null;
  return {
    session,
    position: duration > 0 ? Math.min(position, duration) : position,
    duration,
    state,
    order,
  };
}

function json(value: Answer, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(value, { status, headers: { ...SAFE_HEADERS, ...headers } });
}

const refuse = (error: string, status: number, extra: Partial<PhoneError> = {}) =>
  json({ error, ...extra }, status);

const NOT_FOUND = "Kunai does not know this title any more. Search for it again.";
const BAD_REQUEST = "The page sent something Kunai could not read. Reload it.";

/** Answers one request. Kept apart from the ports so tests can call it. */
export function createPhoneHandler(deps: {
  readonly gate: PhoneGate;
  readonly hosts: ReadonlySet<string>;
  readonly library: Pick<
    PhoneLibrary,
    "home" | "search" | "title" | "episodes" | "known" | "playable" | "providerFor" | "resumeAt"
  >;
  readonly playback: Pick<PhonePlayback, "play" | "media" | "subtitle" | "progress">;
  readonly closing: AbortSignal;
  readonly onError?: (message: string) => void;
}): (request: Request, peer: string | undefined) => Promise<Response> {
  const { gate, library, playback } = deps;

  async function answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === "GET") {
      if (pathname === "/") return asset(pageHtml, "text/html");
      if (pathname === "/app.js") return asset(pageScript, "text/javascript");
      if (pathname === "/parts.js") return asset(pageParts, "text/javascript");
      if (pathname === "/stream.js") return asset(pageStream, "text/javascript");
      if (pathname === "/hls.js") return streamPlayerScript();
      if (pathname === "/style.css") return asset(pageStyle, "text/css");
      if (pathname.startsWith("/g/")) {
        // A source that answers with a web page must not get to run it as this one.
        const media = await playback.media(request);
        media.headers.set("content-security-policy", "sandbox; default-src 'none'");
        return media;
      }
    }
    const post = request.method === "POST";
    const body = post ? await request.json().catch(() => null) : {};
    if (!isJsonObject(body)) return refuse(BAD_REQUEST, 400);
    if (post && pathname === "/api/pair")
      return pair({ secret: text(body.secret), code: text(body.code) });

    const device = gate.deviceOf(request);
    if (!device) return refuse("Connect this phone first.", 401, { pair: true });
    const signal = AbortSignal.any([request.signal, deps.closing]);
    if (post) {
      if (pathname === "/api/play") return play(device, body, signal);
      const report = pathname === "/api/progress" ? readProgress(body) : null;
      if (pathname !== "/api/progress") return refuse("Not found.", 404);
      return report
        ? json({ finished: playback.progress(device, report) })
        : refuse(BAD_REQUEST, 400);
    }
    const subtitle = /^\/s\/([0-9a-f-]{36})\/(\d{1,2})$/.exec(pathname);
    if (subtitle?.[1]) return playback.subtitle(device, subtitle[1], Number(subtitle[2]));
    return browse(url, signal);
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

  async function browse(url: URL, signal: AbortSignal): Promise<Response> {
    const key = url.searchParams.get("key") ?? "";
    switch (url.pathname) {
      case "/api/home":
        return json(await library.home(signal));
      case "/api/search": {
        const query = (url.searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY);
        const lane: PhoneLane = url.searchParams.get("lane") === "anime" ? "anime" : "screen";
        return json(
          query ? await library.search(query, lane, signal) : { cards: [], failed: false },
        );
      }
      case "/api/title": {
        const title = await library.title(key, signal);
        return title ? json(title) : refuse(NOT_FOUND, 404);
      }
      case "/api/episodes": {
        const season = whole(Number(url.searchParams.get("season")), 0) ?? 1;
        const episodes = await library.episodes(key, season, signal);
        return episodes ? json({ episodes }) : refuse(NOT_FOUND, 404);
      }
      default:
        return refuse("Not found.", 404);
    }
  }

  async function play(device: string, body: JsonObject, signal: AbortSignal): Promise<Response> {
    const known = library.known(text(body.key) ?? "");
    if (!known) return refuse(NOT_FOUND, 404);
    const season = whole(body.season, 0) ?? 1;
    const episode = whole(body.episode, 0) ?? 1;
    const target = await library.playable(known, { season, episode }, signal);
    const playing = await playback.play({
      device,
      known,
      ...target,
      providerId: library.providerFor(known.lane),
      start: count(body.start, 0) ?? library.resumeAt(known, { season, episode }),
      failed: text(body.failed),
      signal,
    });
    return playing
      ? json(playing)
      : refuse(
          "No source has a version a phone can play right now. Try again later, or play it in Kunai.",
          404,
        );
  }

  return async (request, peer) => {
    // A router that forwards this port must not open the page to the internet.
    if (!peer || !isHomeAddress(peer)) return refuse("Not allowed.", 403);
    if (!isOwnRequest(request, deps.hosts)) return refuse("Not allowed.", 403);
    try {
      return await answer(request);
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
    headers: { ...SAFE_HEADERS, "content-type": `${type}; charset=utf-8` },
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
      maxRequestBodySize: MAX_BODY_BYTES,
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
