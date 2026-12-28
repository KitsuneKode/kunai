/**
 * Parse an `EXT-X` attribute list (`KEY=value,KEY="quoted"`). Quoted values may
 * contain commas; unquoted values terminate at the next comma per RFC 8216.
 */
export function parseHlsTagAttributes(input: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  // Split on commas outside quotes in a single pass. A regex over the same
  // shape backtracks per position on hostile input (a long run of '-' fails
  // the '=' every time), and a hostile playlist is exactly what this parses.
  let start = 0;
  let inQuotes = false;
  const push = (end: number) => {
    const segment = input.slice(start, end);
    start = end + 1;
    const eq = segment.indexOf("=");
    if (eq < 0) return;
    const key = segment.slice(0, eq).trim().toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(key)) return;
    const raw = segment.slice(eq + 1).trim();
    const quoted = raw.startsWith('"') ? /^"([^"]*)"/.exec(raw) : null;
    attrs[key] = raw.startsWith('"') ? (quoted?.[1] ?? "") : raw;
  };
  for (let i = 0; i <= input.length; i++) {
    if (input[i] === '"') inQuotes = !inQuotes;
    if (i === input.length || (input[i] === "," && !inQuotes)) push(i);
  }
  return attrs;
}

export function firstSegmentEncrypted(manifest: string, segmentPath: string): boolean {
  // Only the key in effect at the probed segment matters. Quoted URIs
  // may contain commas and text that looks like METHOD attributes.
  let encrypted = false;
  for (const raw of manifest.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === segmentPath) break;
    if (!/^#EXT-X-KEY:/i.test(line)) continue;
    const method = parseHlsTagAttributes(line.slice("#EXT-X-KEY:".length)).METHOD?.toUpperCase();
    encrypted = method === "AES-128" || method === "SAMPLE-AES" || method === "SAMPLE-AES-CTR";
  }
  return encrypted;
}
