import { lookup } from "node:dns/promises";

/**
 * Hosts Kunai already talks to, run by different companies. One can be blocked
 * or down on a network that works, so every one of them has to fail.
 */
const WITNESSES = ["graphql.anilist.co", "api.themoviedb.org", "github.com"] as const;
const LOOKUP_WAIT_MS = 4_000;

export type HostLookup = (host: string) => Promise<void>;

/** Whether this computer has no connection, as opposed to one source being down. */
export async function isMachineOffline(
  resolveHost: HostLookup = async (host) => {
    await lookup(host);
  },
  waitMs: number = LOOKUP_WAIT_MS,
): Promise<boolean> {
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => timeout.reject(new Error("lookup timed out")), waitMs);
  try {
    await Promise.any(WITNESSES.map((host) => Promise.race([resolveHost(host), timeout.promise])));
    return false;
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}
