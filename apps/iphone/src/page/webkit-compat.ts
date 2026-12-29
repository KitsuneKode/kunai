/**
 * Safari 17.1 lacks `AbortSignal.any` and `Promise.withResolvers` (both shipped in 17.4),
 * which the app and its sources rely on.
 */
export function anySignal(signals: Iterable<AbortSignal>): AbortSignal {
  const list = Array.from(signals);
  const controller = new AbortController();
  const stopped = list.find(({ aborted }) => aborted);
  if (stopped) {
    controller.abort(stopped.reason);
    return controller.signal;
  }
  for (const signal of list)
    signal.addEventListener("abort", () => controller.abort(signal.reason), {
      once: true,
      signal: controller.signal,
    });
  return controller.signal;
}

export function withResolvers<T>(): PromiseWithResolvers<T> {
  let resolve!: PromiseWithResolvers<T>["resolve"];
  let reject!: PromiseWithResolvers<T>["reject"];
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

type Missing = {
  AbortSignal: { any?: (signals: AbortSignal[]) => AbortSignal };
  Promise: { withResolvers?: typeof withResolvers };
};

export function installWebKit171Polyfills(target: Missing = globalThis): void {
  target.AbortSignal.any ??= anySignal;
  target.Promise.withResolvers ??= withResolvers;
}
