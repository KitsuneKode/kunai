import type { ProviderFetchPort, ProviderRuntimeContext, StreamCandidate } from "@kunai/types";

/** A playlist as its server sent it, and the address it finally came from. */
export type ReadPlaylist = { readonly text: string; readonly finalUrl: string };

/** Past this the server may have moved on, so the check asks it again. */
const STILL_FRESH_MS = 15_000;

/**
 * Playlists a source read to learn their quality, kept for the check that
 * follows a moment later. Asking for the same playlist twice cost half a second
 * to two seconds on every play. Each is used once, only for the same address and
 * headers, and the check still fetches the video itself.
 */
const justRead = new WeakMap<
  ProviderFetchPort,
  Map<string, { readonly playlist: ReadPlaylist; readonly at: number }>
>();

export function keepPlaylist(
  context: ProviderRuntimeContext,
  url: string,
  headers: Readonly<Record<string, string>> | undefined,
  playlist: ReadPlaylist,
): void {
  if (!context.fetch) return;
  const kept = justRead.get(context.fetch) ?? new Map();
  justRead.set(context.fetch, kept);
  for (const [key, { at }] of kept) if (Date.now() - at > STILL_FRESH_MS) kept.delete(key);
  kept.set(requestKey(url, headers), { playlist, at: Date.now() });
}

export function takePlaylist(
  context: ProviderRuntimeContext,
  url: string,
  headers: Readonly<Record<string, string>> | undefined,
): ReadPlaylist | undefined {
  const kept = context.fetch && justRead.get(context.fetch);
  const key = requestKey(url, headers);
  const found = kept?.get(key);
  kept?.delete(key);
  return found && Date.now() - found.at <= STILL_FRESH_MS ? found.playlist : undefined;
}

function requestKey(url: string, headers: Readonly<Record<string, string>> | undefined): string {
  const sent = Object.entries(headers ?? {})
    .map(([name, value]) => `${name.toLowerCase()}:${value}`)
    .sort();
  return JSON.stringify([url, sent]);
}

type CheckedStream = Pick<StreamCandidate, "url">;

export type VerifiedVariantPlaylist = {
  readonly url: string;
  readonly playlist: ReadPlaylist;
};

export type VerifiedPlaylists = {
  readonly playlist: ReadPlaylist;
  readonly variant?: VerifiedVariantPlaylist;
};

// Hand only a verified candidate its own guarded read. Object identity keeps
// it out of saved inventories, other sessions and reselected sibling streams.
const verified = new WeakMap<CheckedStream, { key: string; read: VerifiedPlaylists; at: number }>();

export function keepVerifiedPlaylist(
  candidate: CheckedStream,
  url: string,
  headers: Record<string, string> | undefined,
  playlist: ReadPlaylist,
  variant?: VerifiedVariantPlaylist,
) {
  verified.set(candidate, {
    key: requestKey(url, headers),
    read: variant ? { playlist, variant } : { playlist },
    at: Date.now(),
  });
}

export function takeVerifiedPlaylists(
  candidate: CheckedStream | undefined,
  url: string,
  headers: Record<string, string>,
): VerifiedPlaylists | undefined {
  if (!candidate) return;
  const entry = verified.get(candidate);
  verified.delete(candidate);
  if (entry && Date.now() - entry.at <= STILL_FRESH_MS && entry.key === requestKey(url, headers))
    return entry.read;
}

export function takeVerifiedPlaylist(
  candidate: CheckedStream | undefined,
  url: string,
  headers: Record<string, string>,
): ReadPlaylist | undefined {
  return takeVerifiedPlaylists(candidate, url, headers)?.playlist;
}
