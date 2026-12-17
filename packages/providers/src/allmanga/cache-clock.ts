/**
 * The one cache clock for every AllManga module cache. Tests swap it to freeze
 * TTL expiry; the indirection means caches constructed once still read the
 * current clock after a swap.
 */
let providerCacheNow: () => number = Date.now;

export function readProviderCacheClock(): number {
  return providerCacheNow();
}

export function setAllMangaClockForTest(now: () => number): void {
  providerCacheNow = now;
}

export function resetAllMangaClock(): void {
  providerCacheNow = Date.now;
}
