import { expect, jest, spyOn, test } from "bun:test";

import { readServeOptions, serve } from "@/app/serve/run-serve";
import { BACKGROUND_REFRESH_INTERVAL_MS } from "@/services/providers/provider-hotfix-manifest";

import { createIsolatedContainer } from "./helpers/isolated-container";

test("serve loads sources after opening, retries while open and stops with the server", async () => {
  const { container, dispose } = await createIsolatedContainer("serve-sources");
  const stop = Promise.withResolvers<void>();
  const loading = Promise.withResolvers<void>();
  const events: string[] = [];
  const ready = spyOn(container.sourceUpdates, "ready").mockImplementation(() => {
    events.push("load");
    return loading.promise;
  });
  const refresh = spyOn(container.sourceUpdates, "refresh").mockResolvedValue({
    status: "skipped",
  });
  const raw = container.config.getRaw();
  const config = spyOn(container.config, "getRaw").mockReturnValue({ ...raw, offlineMode: true });
  const network = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 404 }));
  jest.useFakeTimers();
  const serving = serve(
    container,
    { ...readServeOptions(["--no-open"], () => []), port: 0 },
    () => stop.promise,
    () => events.push("welcome"),
  );
  try {
    expect(events).toEqual(["welcome", "load"]);
    loading.resolve();
    await jest.advanceTimersByTimeAsync(BACKGROUND_REFRESH_INTERVAL_MS);
    expect(ready).toHaveBeenCalledTimes(2);
    config.mockReturnValue({ ...raw, offlineMode: false, sourceUpdates: false });
    await jest.advanceTimersByTimeAsync(BACKGROUND_REFRESH_INTERVAL_MS);
    expect(network).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    config.mockReturnValue({ ...raw, offlineMode: false, sourceUpdates: true });
    await jest.advanceTimersByTimeAsync(BACKGROUND_REFRESH_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledWith("background");
    stop.resolve();
    await serving;
    jest.advanceTimersByTime(BACKGROUND_REFRESH_INTERVAL_MS);
    expect(ready).toHaveBeenCalledTimes(4);
  } finally {
    loading.resolve();
    stop.resolve();
    await serving;
    jest.useRealTimers();
    network.mockRestore();
    config.mockRestore();
    dispose();
  }
});
