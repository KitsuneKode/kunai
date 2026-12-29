import { isJsonObject, type JsonObject } from "@kunai/types";

export type BodyReadResult =
  | { readonly ok: true; readonly body: JsonObject }
  | { readonly ok: false; readonly reason: "too-large" | "invalid" | "aborted" };

/**
 * Reads a POST request's JSON object while enforcing a hard byte ceiling on the stream,
 * so chunked transfer encoding without `Content-Length` cannot bypass the limit.
 */
export async function readJsonBody(
  request: Request,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<BodyReadResult> {
  if (request.method !== "POST") return { ok: true, body: {} };
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, reason: "too-large" };
  }
  if (!request.body) return { ok: false, reason: "invalid" };
  const reader = request.body.getReader();
  const onAbort = () => void reader.cancel("aborted").catch(() => {});
  signal?.addEventListener("abort", onAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (signal?.aborted) return { ok: false, reason: "aborted" };
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("too-large").catch(() => {});
        return { ok: false, reason: "too-large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: signal?.aborted ? "aborted" : "invalid" };
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  if (signal?.aborted) return { ok: false, reason: "aborted" };
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isJsonObject(parsed) ? { ok: true, body: parsed } : { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

/** A request's JSON, or null when it is not an object. The iPhone app reads its own requests with this. */
export async function bodyOf(request: Request): Promise<JsonObject | null> {
  if (request.method !== "POST") return {};
  const body: unknown = await request.json().catch(() => null);
  return isJsonObject(body) ? body : null;
}
