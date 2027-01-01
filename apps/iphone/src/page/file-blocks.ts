const BLOCK = 512_000;
const MAX_PENDING = 6;

export type RangeFetch = (start: number, end: number, signal: AbortSignal) => Promise<Response>;

/** One group per seek. Cancelling an old reader must leave its replacement alone. */
export function fileBlocks(get: RangeFetch, start: number, end: number, signal: AbortSignal) {
  const group = new AbortController();
  const pending: Promise<Uint8Array<ArrayBuffer>>[] = [];
  function stop() {
    signal.removeEventListener("abort", stop);
    group.abort(signal.reason);
    pending.length = 0;
  }
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });
  async function fetchBlock(from: number, to: number) {
    const answer = await get(from, to, group.signal);
    const bytes = new Uint8Array(await answer.arrayBuffer());
    if (bytes.length !== to - from) throw new Error("Incomplete video range");
    return bytes;
  }
  let at = start;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        group.signal.throwIfAborted();
        while (at < end && pending.length < MAX_PENDING) {
          const to = Math.min(end, at + BLOCK);
          const block = fetchBlock(at, to);
          // Report failures in playback order, even when a later block fails first.
          block.catch(() => {});
          pending.push(block);
          at = to;
        }
        const next = await pending.shift();
        group.signal.throwIfAborted();
        if (next) controller.enqueue(next);
        if (at === end && pending.length === 0) {
          signal.removeEventListener("abort", stop);
          controller.close();
        }
      } catch (error) {
        stop();
        throw error;
      }
    },
    cancel: stop,
  });
}
