import { detectImageCapability } from "@/image";
import { getTerminalCellPixels } from "@/image/cell-size";

import { recordPosterFetch } from "./diagnostics/render-trace";
import { ByteBudgetLruCache } from "./poster-byte-cache";
import { renderPreparedPoster, resolvePosterRenderPlan } from "./poster-renderer";
import { clearPosterSourceCache, fetchPosterSource, resolvePosterUrl } from "./poster-source-cache";
import type { PictureSlot, PosterResult } from "./poster-types";
import { clearPreparedPosterCache, fadedPoster, getPreparedPoster } from "./prepared-poster-cache";
import { freePictures, heldPicture, holdPicture, isPictureHeld } from "./terminal-pictures";

// Finished drawings that are bytes on our side: encoded Sixel, inline images and
// colour blocks. What Kitty holds is in `terminal-pictures`.
const drawings = new ByteBudgetLruCache<string, PosterResult>({
  maxEntries: 64,
  maxBytes: 8 * 1024 * 1024,
  weight: (drawing) =>
    drawing.kind === "sixel"
      ? drawing.sixel.length + (drawing.kitty?.transmission.length ?? 0)
      : drawing.kind === "text"
        ? drawing.placeholder.length
        : 0,
});
const posterInflight = new Map<string, Promise<PosterResult>>();
const runtime = {
  detectImageCapability,
};

/** Free what the terminal holds and forget what was drawn. */
export function clearRenderedPosterImages(): void {
  freePictures();
  drawings.clear();
  posterInflight.clear();
}

export function deleteAllKittyImages(): void {
  clearRenderedPosterImages();
  clearPosterSourceCache();
  clearPreparedPosterCache();
}

export const __testing = {
  runtime,
};

export type PosterFetchOptions = {
  rows: number;
  cols: number;
  variant?: "preview" | "detail";
  allowKitty?: boolean;
  /** Disable framebuffer Sixel on frequently repainting Ink surfaces. */
  allowSixel?: boolean;
  /** Chafa symbols inside Ink — does not claim Kitty placements. */
  inkEmbedded?: boolean;
  placementSlot?: PictureSlot;
  /** Crop to fill the pane and fade every edge into this colour. */
  fadeInto?: string;
  signal?: AbortSignal;
};

/**
 * Cache identity for one poster render. Extracted so the synchronous probe
 * (`isPosterCached`) and `fetchPoster` can never drift: a probe computing its
 * own key would silently report misses and make every render spin.
 */
function posterCacheKey(
  url: string,
  {
    rows,
    cols,
    variant = "preview",
    allowSixel = true,
    inkEmbedded = false,
    placementSlot,
    fadeInto,
  }: PosterFetchOptions,
) {
  const resolved = resolvePosterUrl(url, { cols, variant });
  const detectedRenderer = runtime.detectImageCapability().renderer;
  const rendererKey = inkEmbedded
    ? "ink-embedded"
    : !allowSixel &&
        (detectedRenderer === "sixel" ||
          detectedRenderer === "iterm-inline" ||
          detectedRenderer === "kitty-direct")
      ? `${detectedRenderer}-text-fallback`
      : detectedRenderer;
  // Kitty shows one upload in as many places as it likes. The others name the slot they draw in.
  const slotKey =
    placementSlot && !inkEmbedded && rendererKey !== "kitty-native" ? `:${placementSlot}` : "";
  const pixels =
    !inkEmbedded &&
    (rendererKey === "kitty-native" ||
      rendererKey === "kitty-direct" ||
      rendererKey === "sixel" ||
      rendererKey === "iterm-inline")
      ? getTerminalCellPixels()
      : null;
  const pixelKey = pixels ? `:${pixels.width}x${pixels.height}px` : "";
  return {
    key: `${resolved}:${rows}x${cols}:${rendererKey}${slotKey}${pixelKey}${fadeInto ?? ""}`,
    resolved,
    rendererKey,
  };
}

/**
 * Synchronous "will this render without I/O?" probe.
 *
 * Only the spinner policy uses this: a poster already in cache paints on the
 * very next frame, so arming a spinner for it would flash rose for one frame on
 * every revisit. Deliberately conservative — an in-flight entry counts as a miss
 * (it has not painted yet).
 */
export function isPosterCached(url: string | undefined, options: PosterFetchOptions): boolean {
  if (!url) return false;
  const { key } = posterCacheKey(url, options);
  return isPictureHeld(key) || drawings.has(key);
}

export async function fetchPoster(
  url: string | undefined,
  {
    rows,
    cols,
    variant = "preview",
    allowKitty = true,
    allowSixel = true,
    inkEmbedded = false,
    placementSlot,
    fadeInto,
    signal,
  }: PosterFetchOptions,
): Promise<PosterResult> {
  if (!url) return { kind: "none" };
  if (signal?.aborted) return { kind: "none" };
  if (!inkEmbedded && !allowKitty) return { kind: "none" };
  const capability = runtime.detectImageCapability();
  if (!inkEmbedded && (!capability.available || capability.renderer === "none")) {
    return { kind: "none" };
  }
  const { key, resolved, rendererKey } = posterCacheKey(url, {
    rows,
    cols,
    variant,
    allowSixel,
    inkEmbedded,
    placementSlot,
    fadeInto,
  });

  // The URL contract refused this reference — nothing safe to fetch.
  if (!resolved) return { kind: "none" };

  const cached = heldPicture(key)?.poster ?? drawings.get(key);
  if (cached) {
    recordPosterFetch({ cacheHit: true, renderer: rendererKey });
    return cached;
  }

  // Never join an in-flight task when this caller has an AbortSignal — the leader
  // may abort to `{ kind: "none" }` and blank a remount that should still render.
  const inflight = posterInflight.get(key);
  if (inflight && !signal) {
    recordPosterFetch({ cacheHit: true, renderer: rendererKey });
    return inflight;
  }

  recordPosterFetch({ cacheHit: false, spawned: true, renderer: rendererKey });
  const task = (async (): Promise<PosterResult> => {
    try {
      if (signal?.aborted) return { kind: "none" };
      // Plan before fetching: the plan carries the pixel bounds preparation
      // needs, and a null plan means nothing can draw, so the bytes would be
      // wasted.
      const renderOptions = {
        rows,
        cols,
        allowKitty,
        allowSixel,
        inkEmbedded,
        placementSlot,
        signal,
      };
      const plan = resolvePosterRenderPlan(renderOptions);
      if (!plan) return { kind: "none" };

      const source = await fetchPosterSource(resolved, { cols, variant, signal });
      if (!source || signal?.aborted) return { kind: "none" };

      const prepared = fadeInto
        ? await fadedPoster(source, plan, fadeInto, signal)
        : await getPreparedPoster(source, plan.bounds, signal);
      if (!prepared || signal?.aborted) return { kind: "none" };

      const result = await renderPreparedPoster(prepared, plan, renderOptions);
      if (result.kind === "kitty") {
        const { width, height } = prepared.image;
        const picture = { imageId: result.imageId, bytes: width * height * 4, poster: result };
        // Sent is sent: a row passed by while scrolling is ready when it comes back.
        const { poster } = holdPicture(key, picture);
        return poster && !signal?.aborted ? poster : { kind: "none" };
      }
      if (signal?.aborted) return { kind: "none" };
      if (result.kind !== "none") drawings.set(key, result);
      return result;
    } catch {
      return { kind: "none" };
    }
  })();

  posterInflight.set(key, task);

  try {
    return await task;
  } finally {
    // A second abort-capable caller may have replaced this key while the first
    // task was still running. Only the task that currently owns the slot may
    // clear it; otherwise a late caller misses the newer work and redundantly
    // fetches/encodes the same poster again.
    if (posterInflight.get(key) === task) posterInflight.delete(key);
  }
}

export { resolvePosterUrl } from "./poster-source-cache";
export type { PosterResult } from "./poster-types";
