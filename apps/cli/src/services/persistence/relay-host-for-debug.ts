/** Host-only relay URL for debug logs: the full URL can carry path/query. */
export function relayHostForDebug(baseUrl: string | undefined): string {
  if (!baseUrl) return "";
  try {
    return new URL(baseUrl).host;
  } catch {
    return "unparseable";
  }
}
