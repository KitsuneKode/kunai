/**
 * Safari 17.1 lacks `AbortSignal.any` and `Promise.withResolvers` (both shipped in 17.4),
 * which bundled CLI and provider code relies on. Provide minimal fallbacks when missing.
 */
export function installWebKit171Polyfills(
  target: { AbortSignal: typeof AbortSignal; Promise: typeof Promise } = globalThis,
): void {
  if (typeof target.AbortSignal.any !== "function") {
    target.AbortSignal.any = (signals: Iterable<AbortSignal>): AbortSignal => {
      const list = Array.from(signals);
      const controller = new AbortController();
      for (const signal of list) {
        if (signal.aborted) {
          controller.abort(signal.reason);
          return controller.signal;
        }
      }
      const cleanups = list.map((signal) => {
        const onAbort = () => {
          for (const stop of cleanups) stop();
          controller.abort(signal.reason);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        return () => signal.removeEventListener("abort", onAbort);
      });
      return controller.signal;
    };
  }
  if (typeof target.Promise.withResolvers !== "function") {
    target.Promise.withResolvers = <T>() => {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new target.Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }
}
