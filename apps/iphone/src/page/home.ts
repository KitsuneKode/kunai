// Runs as soon as the navigation elements exist, before the parser reaches
// the larger embedded assets. Early requests stay inside the page while the
// real fetch implementation and Scriptable bridge are being installed.
Object.assign(window, { KunaiInside: {} });
const attached = new Promise<void>((resolve) => {
  addEventListener("kunai:attached", () => resolve(), { once: true });
});
const wait: typeof window.fetch = Object.assign(
  async (...args: Parameters<typeof window.fetch>) => {
    await attached;
    if (window.fetch === wait) throw new Error("Kunai could not start.");
    return window.fetch(...args);
  },
  window.fetch,
);
window.fetch = wait;
void import("@/app/serve/web/app.js");
