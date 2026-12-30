import { lookup } from "node:dns/promises";

import { firstAnswer } from "./first-answer";

export type StreamReachabilityFetch = (url: string, init: RequestInit) => Promise<Response>;

const MAX_PROBE_REDIRECT_HOPS = 3;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Provider-supplied URLs are untrusted input: a page or playlist can name a
 * loopback, link-local, or LAN target and the probe would otherwise fetch it —
 * a server-side request forgery by a site's own markup. Nothing a provider
 * offers should ever be private, so the gate is simple: http(s) only, public
 * literal hosts only, and (on the real fetch path) DNS answers checked too.
 *
 * `blockedLiteralTargetReason` is the synchronous half — scheme, host shape,
 * and literal ranges, no DNS — so an injected fetch sees no extra microtask.
 * The network path validates DNS answers and connects only to a vetted IP.
 */
export function blockedLiteralTargetReason(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "unparseable URL";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "unsupported scheme";
  }
  if (parsed.username || parsed.password) return "URL credentials";
  const host = stripTrailingDots(parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase());
  if (!host) return "empty host";
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return "local name";
  }
  const literal = isPrivateLiteralAddress(host);
  if (literal) return literal;
  // A single-label name is an intranet name; public DNS names always carry a dot.
  if (!host.includes(".") && !host.includes(":")) {
    return "single-label host";
  }
  return null;
}

/** Dotted-quad parse; WHATWG URL canonicalises exotic forms before we see them. */
function parseIpv4(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m || !m[1] || !m[2] || !m[3] || !m[4]) return null;
  const parts: [number, number, number, number] = [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    Number(m[4]),
  ];
  return parts.every((p) => p <= 255) ? parts : null;
}

function isPrivateIpv4(parts: readonly [number, number, number, number]): boolean {
  const a = parts[0];
  const b = parts[1];
  const c = parts[2];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local
    (a === 172 && b >= 16 && b <= 31) ||
    // Only these /24s are reserved: the rest of 192.0/16, 198.51/16 and
    // 203.0/16 is public (192.0.78.0/24 hosts WordPress.com, for one).
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF protocol, TEST-NET-1
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast + reserved + broadcast
  );
}

/** 100::/64 (discard-only, RFC 6666), in compressed or expanded form. */
function isIpv6DiscardOnly(host: string): boolean {
  const [head = "", tail] = host.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const hextets =
    tail === undefined
      ? left
      : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  const [h0, h1, h2, h3] = hextets.map((part) => parseInt(part || "0", 16));
  return h0 === 0x100 && h1 === 0 && h2 === 0 && h3 === 0;
}

/** IPv6-mapped IPv4 (`::ffff:7f00:1`) and NAT64 (`64:ff9b::a9fe:1`) unwrap to v4 checks. */
function embeddedIpv4(host: string): [number, number, number, number] | null {
  const tail = host.match(/(?:^|:)(\d{1,3}(?:\.\d{1,3}){3})$/)?.[1];
  if (tail) return parseIpv4(tail);
  const hexTail = host.match(/(?:^|:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/) ?? null;
  if (!hexTail?.[1] || !hexTail[2]) return null;
  const hi = parseInt(hexTail[1], 16);
  const lo = parseInt(hexTail[2], 16);
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];
}

function isPrivateLiteralAddress(host: string): string | null {
  const v4 = parseIpv4(host);
  if (v4) {
    return isPrivateIpv4(v4) ? "private address" : null;
  }
  if (!host.includes(":")) return null;
  if (host === "::" || host === "::1") return "loopback address";
  const embedded = embeddedIpv4(host);
  if (
    (host.startsWith("::ffff:") || host.startsWith("64:ff9b::")) &&
    embedded &&
    isPrivateIpv4(embedded)
  ) {
    return "private address";
  }
  const first = parseInt(host.split(":", 1)[0] || "0", 16);
  if (
    (first & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (first & 0xfe00) === 0xfc00 || // fc00::/7 ULA
    (first & 0xffc0) === 0xfec0 || // fec0::/10 site-local
    (first & 0xff00) === 0xff00 ||
    // ff00::/8 multicast
    host.startsWith("2001:db8") ||
    host.startsWith("2001:0db8") ||
    isIpv6DiscardOnly(host)
  ) {
    return "private address";
  }
  return null;
}

/**
 * A DNS lookup the caller can still cancel out of. Resolves `undefined` on
 * abort rather than rejecting, so a guarded walk reports its own `timeout`
 * instead of surfacing an abort error; the late answer is discarded.
 */
function awaitLookup(
  addresses: Promise<readonly string[]>,
  signal?: AbortSignal | null,
): Promise<readonly string[] | undefined> {
  if (!signal) return addresses;
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    void addresses
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

async function resolveHostAddresses(host: string): Promise<string[]> {
  if (parseIpv4(host) || host.includes(":")) return [host];
  try {
    const answers = await lookup(host, { all: true });
    return answers.map((a) => a.address);
  } catch {
    // Never fall back to an unchecked second resolver on lookup failure.
    return [];
  }
}

/**
 * The addresses to connect to, in order. A player tries both families and keeps
 * whichever answers. A check that held on to the first answer called a stream
 * dead on every network that offers IPv6 and does not carry it, so IPv4 goes
 * first and one other address gets its turn.
 */
function addressesToTry(addresses: readonly string[]): readonly string[] {
  const v4 = addresses.filter((address) => !address.includes(":"));
  const v6 = addresses.filter((address) => address.includes(":"));
  const [first, second] = v4.length > 0 ? [v4[0], v6[0] ?? v4[1]] : v6;
  return [first, second].filter((address): address is string => address !== undefined);
}

/**
 * The address that last answered for a host. DNS hands the same addresses back
 * in a new order each time, so every step of a check opened a new connection.
 * It is only a preference among addresses that were looked up and checked again.
 */
const lastAnswered = new Map<string, string>();
const LAST_ANSWERED_MAX = 64;

function answeredFirst(host: string, addresses: readonly string[]): readonly string[] {
  const known = lastAnswered.get(host);
  if (!known || !addresses.includes(known)) return addressesToTry(addresses);
  const [other] = addressesToTry(addresses.filter((address) => address !== known));
  return other ? [known, other] : [known];
}

function rememberAnswered(host: string, address: string): void {
  lastAnswered.delete(host);
  lastAnswered.set(host, address);
  const oldest = lastAnswered.keys().next().value;
  if (lastAnswered.size > LAST_ANSWERED_MAX && oldest) lastAnswered.delete(oldest);
}

/**
 * Which hop a probe failed on. After a redirect the failing host is the
 * redirect target, not the URL the caller asked for, and refusal evidence must
 * name the host that actually failed. Recorded beside the error rather than by
 * wrapping it, so callers that throw their own typed errors from a fetch port
 * still catch exactly what they threw.
 */
const probeFailureTargets = new WeakMap<Error, string>();

/** The URL of the hop a probe error came from, when `fetchProbeTarget` saw it. */
export function probeFailureTarget(error: Error): string | undefined {
  return probeFailureTargets.get(error);
}

export type ProbeFetchOutcome =
  | {
      readonly kind: "response";
      readonly response: Response;
      /** The URL the last hop actually fetched — redirect targets change the
       *  base that relative playlist URIs resolve against. */
      readonly finalUrl: string;
    }
  | { readonly kind: "blocked"; readonly reason: string; readonly url: string }
  | { readonly kind: "timeout" };

/**
 * The platform `fetch` as it existed when this module loaded.
 *
 * `fetchGuardedStreamTarget` treats `fetchImpl === platformFetch` as "this is
 * the real network path, so DNS-check the answers". Tests stub
 * `globalThis.fetch` and then pass that same binding, which made a live
 * `=== fetch` identity true and turned every documentation host
 * (`example.com` → 192.0.2.1) or DNS sinkhole into `blocked-target`.
 * Comparing against the captured platform function keeps DNS on the real
 * path and off the stubbed one.
 */
const platformFetch: typeof fetch = fetch;

/** True only for the platform `fetch` captured at module load — not a stub of `globalThis.fetch`. */
export function isGuardedPlatformFetch(fetchImpl: StreamReachabilityFetch): boolean {
  return fetchImpl === platformFetch;
}

/** Past this an address that said nothing gets company from the host's other one. */
const QUIET_ADDRESS_MS = 1_500;

function discardBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

/**
 * One probe request, following redirects by hand so each hop is re-validated.
 * `redirect: "manual"` keeps a trusted Location header from steering the probe
 * somewhere the initial URL was already checked not to go.
 */
export async function fetchProbeTarget(options: {
  readonly fetchImpl: StreamReachabilityFetch;
  readonly url: string;
  readonly init: RequestInit;
  readonly remaining: () => number;
  readonly parentSignal?: AbortSignal;
  readonly resolveNamesFor: (url: string) => boolean;
  /** Resolver seam; production uses the system resolver and pins its answer. */
  readonly resolveAddresses?: (host: string) => Promise<readonly string[]>;
  /** `false` returns the redirect response instead of following Location. */
  readonly followRedirects?: boolean;
  /** Drop even transport hints on a cross-origin redirect. */
  readonly omitCrossOriginHeaders?: boolean;
}): Promise<ProbeFetchOutcome> {
  // One signal for the whole walk: the request's own and the caller's parent
  // both cancel every hop, including the DNS wait in between.
  const signal =
    options.init.signal && options.parentSignal
      ? AbortSignal.any([options.init.signal, options.parentSignal])
      : (options.init.signal ?? options.parentSignal);
  let target = options.url;
  const blocked = (reason: string): ProbeFetchOutcome => ({ kind: "blocked", reason, url: target });
  let headersInit = options.init.headers;
  for (let hop = 0; ; hop++) {
    if (signal?.aborted || options.remaining() <= 0) {
      return { kind: "timeout" };
    }
    const literalBlocked = blockedLiteralTargetReason(target);
    if (literalBlocked) {
      return blocked(literalBlocked);
    }
    let requestTargets: readonly string[] = [target];
    let triedAddresses: readonly string[] = [];
    let requestInit: RequestInit & { proxy?: false; tls?: { serverName: string } } =
      headersInit === options.init.headers
        ? options.init
        : { ...options.init, headers: headersInit };
    // The transport must use the address we checked, not resolve the hostname
    // again. Keep the logical URL for redirect bases and credential boundaries.
    if (options.resolveNamesFor(target)) {
      const parsed = new URL(target);
      const host = parsed.hostname.replace(/^\[|\]$/g, "");
      const addresses = await awaitLookup(
        (options.resolveAddresses ?? resolveHostAddresses)(host),
        signal,
      );
      if (!addresses || signal?.aborted) {
        return { kind: "timeout" };
      }
      if (addresses.length === 0) {
        return blocked(`No vetted DNS address for ${host}`);
      }
      for (const address of addresses) {
        const reason = isPrivateLiteralAddress(address);
        if (reason) {
          return blocked(`${reason} (DNS answer for ${host})`);
        }
      }
      triedAddresses = answeredFirst(host, addresses);
      requestTargets = triedAddresses.map((address) => {
        const pinned = new URL(target);
        pinned.hostname = address.includes(":") ? `[${address}]` : address;
        return pinned.toString();
      });
      const headers = new Headers(headersInit);
      headers.set("Host", parsed.host);
      requestInit = {
        ...options.init,
        headers,
        // Environment proxies would resolve the hostname outside this guard.
        proxy: false,
        ...(parsed.protocol === "https:" ? { tls: { serverName: host } } : {}),
      };
    }
    // Nothing is dispatched once the caller is done waiting: not the first
    // hop, and not a redirect the previous hop just answered.
    if (signal?.aborted || options.remaining() <= 0) {
      return { kind: "timeout" };
    }
    let response: Response;
    try {
      // An address that refuses or hangs says nothing about the host's other one.
      const winner = await firstAnswer(
        requestTargets.map((requestTarget, index) => async (attemptSignal: AbortSignal) => {
          const answer = await options.fetchImpl(requestTarget, {
            ...requestInit,
            redirect: "manual",
            signal: attemptSignal,
          });
          return { answer, index };
        }),
        {
          quietMs: QUIET_ADDRESS_MS,
          signal,
          discard: ({ answer }) => discardBody(answer),
        },
      );
      response = winner.answer;
      const host = new URL(target).hostname;
      const answeredAddress = triedAddresses[winner.index];
      // Signed stream URLs (for example Ravok's md5 token) can be bound to the
      // IP family that requested them. On dual-stack hosts, trying IPv4 first
      // hits a 403 when the token was signed over IPv6, so give the other
      // vetted family one chance before accepting 403 or caching the address.
      if (
        response.status === 403 &&
        answeredAddress &&
        !signal?.aborted &&
        options.remaining() > 0
      ) {
        const altIndex = triedAddresses.findIndex(
          (address) => address.includes(":") !== answeredAddress.includes(":"),
        );
        const altTarget = altIndex >= 0 ? requestTargets[altIndex] : undefined;
        const altAddress = altIndex >= 0 ? triedAddresses[altIndex] : undefined;
        if (altTarget && altAddress) {
          try {
            const altAnswer = await options.fetchImpl(altTarget, {
              ...requestInit,
              redirect: "manual",
              signal,
            });
            if (altAnswer.status !== 403) {
              discardBody(response);
              response = altAnswer;
              rememberAnswered(host, altAddress);
            } else {
              discardBody(altAnswer);
            }
          } catch {
            // Keep the original 403 if the alternate family cannot be reached.
          }
        }
      } else if (answeredAddress && response.status !== 403) {
        rememberAnswered(host, answeredAddress);
      }
    } catch (error) {
      if (error instanceof Error) probeFailureTargets.set(error, target);
      throw error;
    }
    if (options.followRedirects !== false && REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      if (location && hop < MAX_PROBE_REDIRECT_HOPS) {
        try {
          const next = new URL(location, target);
          // Match undici's own redirect hygiene: credentials do not cross
          // origins, even when every hop individually validates as public.
          if (next.origin !== new URL(target).origin && headersInit) {
            headersInit = options.omitCrossOriginHeaders
              ? undefined
              : filterCrossOriginStreamHeaders(headersInit);
          }
          target = next.toString();
        } catch {
          // A Location we cannot parse is a response, not a redirect.
          return { kind: "response", response, finalUrl: target };
        }
        await response.body?.cancel().catch(() => undefined);
        continue;
      }
    }
    return { kind: "response", response, finalUrl: target };
  }
}

/** Strip trailing DNS root dots in linear time (`localhost.` → `localhost`). */
function stripTrailingDots(host: string): string {
  let end = host.length;
  while (end > 0 && host.charCodeAt(end - 1) === 46) end -= 1;
  return end === host.length ? host : host.slice(0, end);
}

const CROSS_ORIGIN_STREAM_HEADERS = new Set([
  "accept",
  "accept-language",
  "origin",
  "referer",
  "user-agent",
  "range",
  "if-range",
]);

/** Only transport hints cross resource origins; unknown fields may be credentials. */
export function filterCrossOriginStreamHeaders(headers: RequestInit["headers"]): Headers {
  const filtered = new Headers();
  new Headers(headers).forEach((value, name) => {
    if (CROSS_ORIGIN_STREAM_HEADERS.has(name)) filtered.set(name, value);
  });
  return filtered;
}

/**
 * The same target guard for fetches that are not reachability probes — the
 * HLS ladder expands a provider-supplied master URL before the resolve gate
 * sees its variants, so it borrows the blocklist and per-hop redirect checks.
 * DNS answers are validated only when the impl is the platform `fetch`
 * captured at module load; a stubbed or injected impl owns its destinations.
 * A relay port resolves on the relay's side, where local answers mean nothing.
 */
export function fetchGuardedStreamTarget(options: {
  readonly fetchImpl: StreamReachabilityFetch;
  readonly url: string;
  readonly init: RequestInit;
  readonly signal?: AbortSignal;
  readonly resolvesLocally?: (url: string) => boolean;
  readonly resolveAddresses?: (host: string) => Promise<readonly string[]>;
  readonly omitCrossOriginHeaders?: boolean;
}): Promise<ProbeFetchOutcome> {
  return fetchProbeTarget({
    fetchImpl: options.fetchImpl,
    url: options.url,
    init: { ...options.init, signal: options.signal },
    remaining: () => 1, // the caller's signal owns the deadline
    parentSignal: options.signal,
    resolveNamesFor:
      options.resolvesLocally ??
      (() => Boolean(options.resolveAddresses) || isGuardedPlatformFetch(options.fetchImpl)),
    resolveAddresses: options.resolveAddresses,
    omitCrossOriginHeaders: options.omitCrossOriginHeaders,
  });
}
