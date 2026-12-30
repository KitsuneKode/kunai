import type { ProviderRuntimeContext } from "@kunai/types";

function isConnectionReset(error: Error): boolean {
  if ("code" in error && error.code === "ECONNRESET") return true;
  return /ECONNRESET|socket hang up/i.test(error.message);
}

/** Asks once more when the connection was dropped. Any other failure stands. */
export async function retryOnceAfterReset<T>(
  context: ProviderRuntimeContext,
  ask: () => Promise<T>,
): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (context.signal?.aborted || !(error instanceof Error) || !isConnectionReset(error))
      throw error;
    return ask();
  }
}
