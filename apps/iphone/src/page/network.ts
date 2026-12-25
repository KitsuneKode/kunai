import { ask, toBase64 } from "./bridge";

/** Answers to these carry no body, and `Response` refuses one. */
const NO_BODY = new Set([101, 204, 205, 304]);
/** These name how the bytes travelled. What crosses the bridge is already unpacked. */
const TRAVEL_HEADERS = new Set(["content-encoding", "content-length", "transfer-encoding"]);

/** Kunai connects to an address it looked up and names the site beside it. The phone looks up names. */
function address(url: string, headers: Headers): string {
  const host = headers.get("host");
  if (!host) return url;
  headers.delete("host");
  const named = new URL(url);
  named.host = host;
  return named.href;
}

/**
 * `fetch` for addresses outside the page, carried out by Scriptable.
 *
 * The rest of Kunai uses it as it uses Bun's: any header, any site, and
 * `redirect: "manual"`. The answer arrives whole, never in parts.
 */
export async function fetchOutside(request: Request, given: Headers, manual: boolean) {
  const url = address(request.url, given);
  const body = request.body === null ? undefined : new Uint8Array(await request.arrayBuffer());
  const { signal } = request;
  signal.throwIfAborted();
  const over = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const answer = await Promise.race([
    ask({
      fetch: {
        url,
        method: request.method,
        headers: Object.fromEntries(given),
        body: body && toBase64(body),
        follow: !manual,
      },
    }),
    over,
  ]);
  const headers = new Headers();
  for (const [name, value] of Object.entries(answer.headers)) {
    if (TRAVEL_HEADERS.has(name.toLowerCase())) continue;
    try {
      headers.set(name, value);
    } catch {
      // A header a browser cannot hold is one nothing here reads.
    }
  }
  if (!NO_BODY.has(answer.status)) headers.set("content-length", String(answer.bytes.length));
  const response = new Response(NO_BODY.has(answer.status) ? null : answer.bytes, {
    status: answer.status,
  });
  // A browser's own `Response` hides cookies, and some sources need theirs.
  Object.defineProperty(response, "headers", { value: headers });
  Object.defineProperty(response, "url", { value: answer.url || url });
  return response;
}
