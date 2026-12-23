import { codeMetadata } from "../code-metadata";
import type { Kind } from "./titles";

/**
 * The names of the sources Kunai really asks, in the order it asks them.
 *
 * Read on the server and handed to the demo, so the browser never downloads the
 * metadata they come from.
 */
export function demoSources() {
  const names = new Map<string, string>(
    codeMetadata.providers.map((provider) => [provider.id, provider.displayName]),
  );
  const asked = (order: readonly string[]) => order.map((id) => names.get(id) ?? id);
  const { series, anime } = codeMetadata.providerDefaults;
  return {
    films: asked(series.order),
    series: asked(series.order),
    anime: asked(anime.order),
    youtube: asked(["youtube"]),
  } satisfies Record<Kind, readonly string[]>;
}
