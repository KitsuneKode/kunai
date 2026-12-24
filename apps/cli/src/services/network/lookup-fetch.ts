import { getProviderDohResolver, proxyAppliesTo, shouldBypassDoh } from "@kunai/core";
import { createDohFetch } from "@kunai/relay";

/**
 * How long a host may stay silent before the second route starts. A network
 * that answers a name with a dead address does not fail, it says nothing.
 */
const SECOND_ROUTE_MS = 1_200;
/** After the private route wins, it goes first for this long. */
const PRIVATE_FIRST_MS = 10 * 60_000;

export type LookupFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface LookupFetchDependencies {
  readonly system: LookupFetch;
  /** The private route, or null when the user turned it off or it can't be used. */
  readonly privateRoute: (url: URL) => LookupFetch | null;
  readonly now?: () => number;
  readonly setTimer?: (run: () => void, ms: number) => () => void;
}

const systemFetch: LookupFetch = (input, init) => fetch(input, init);

function startTimer(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

/**
 * Fetch for titles, schedules and pictures on networks that block their names.
 *
 * The normal route goes first: it reuses connections, so it is the fast one.
 * When it fails, or a host that has never answered stays silent, the same
 * request goes out with the address looked up over DNS-over-HTTPS. The first
 * answer wins, and the other request is dropped.
 */
export function createLookupFetch(deps: LookupFetchDependencies): LookupFetch {
  const now = deps.now ?? (() => performance.now());
  const setTimer = deps.setTimer ?? startTimer;
  const privateFirstUntil = new Map<string, number>();
  /** A host that answered before is slow now, not blocked. */
  const answered = new Set<string>();

  return async (input, init = {}) => {
    const url = new URL(input);
    const viaPrivate = deps.privateRoute(url);
    if (!viaPrivate) return deps.system(input, init);

    const { host } = url;
    const privateFirst = now() < (privateFirstUntil.get(host) ?? 0);
    const dropped = [new AbortController(), new AbortController()];
    const attempt = async (lane: number): Promise<{ lane: number; response: Response }> => {
      const own = dropped[lane] ?? new AbortController();
      const signal = init.signal ? AbortSignal.any([own.signal, init.signal]) : own.signal;
      signal.throwIfAborted();
      const isPrivate = (lane === 0) === privateFirst;
      const response = await (isPrivate ? viaPrivate : deps.system)(input, { ...init, signal });
      return { lane, response };
    };

    const second = Promise.withResolvers<void>();
    const stopTimer = answered.has(host)
      ? () => {}
      : setTimer(() => second.resolve(), SECOND_ROUTE_MS);
    const first = attempt(0).catch((error) => {
      second.resolve();
      throw error;
    });
    try {
      const winner = await Promise.any([first, second.promise.then(() => attempt(1))]);
      dropped[1 - winner.lane]?.abort();
      if ((winner.lane === 0) === privateFirst) {
        privateFirstUntil.set(host, now() + PRIVATE_FIRST_MS);
      } else {
        privateFirstUntil.delete(host);
        answered.add(host);
      }
      return winner.response;
    } catch {
      // Both failed. The first route's own error is the one worth reporting.
      answered.delete(host);
      const failed = await first;
      return failed.response;
    } finally {
      stopTimer();
    }
  };
}

/** Uses the resolver, and so the Settings switch, that source requests use. */
function privateRoute(url: URL): LookupFetch | null {
  const resolver = getProviderDohResolver();
  if (!resolver || shouldBypassDoh(url.hostname) || proxyAppliesTo(url, process.env)) return null;
  return async (input, init) => {
    if (!(await resolver.resolve(url.hostname, init?.signal ?? undefined))) {
      throw new Error("no private address for this host");
    }
    return createDohFetch({ resolver, baseFetch })(input, init);
  };
}

const baseFetch = (input: string | URL | Request, init?: RequestInit) => fetch(input, init);

/** The one fetch for catalog data and pictures. Without a resolver it is plain `fetch`. */
export const lookupFetch: LookupFetch = createLookupFetch({ system: systemFetch, privateRoute });
