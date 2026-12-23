import { detectImageCapability } from "@/image";
import {
  getTerminalCellPixels,
  subscribeTerminalCellPixels,
  type CellPixels,
} from "@/image/cell-size";
import {
  startTransition,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
} from "react";

import { fetchPoster, isPosterCached } from "./image-pane";
import { plainModeEnabled } from "./plain-mode";
import { buildPlaceholder } from "./poster-renderer";
import type { PictureSlot, PosterResult, PosterState } from "./poster-types";
import { onPicturesLost, showPicture } from "./terminal-pictures";

/**
 * How long an uncached poster may stay pending before a surface may show a
 * spinner. Below this the fetch usually lands within a frame or two and the
 * spinner would read as a flicker, not as progress.
 */
export const POSTER_SPINNER_DELAY_MS = 150;

/** Delays for the bounded failure retries, indexed by attempt number. */
export const POSTER_RETRY_DELAYS_MS = [1_500, 4_000] as const;

type PosterPreviewState = {
  readonly poster: PosterResult;
  readonly posterState: PosterState;
  /** Input identity that produced `poster`; used to hide stale sixel overlays. */
  readonly sourceKey: string | null;
  /**
   * Input identity of the request the surface is currently waiting on. A
   * completion that does not match it belongs to a row the user already left,
   * so it must not paint over the settled one.
   */
  readonly pendingKey: string | null;
  /**
   * True only when this fetch missed the cache AND has been pending past
   * POSTER_SPINNER_DELAY_MS. Surfaces show a spinner on this, never on
   * `posterState === "loading"`, which is also true for cache hits.
   */
  readonly spinner: boolean;
};

type PosterPreviewAction =
  | { type: "reset"; posterState: PosterState }
  | { type: "loading"; sourceKey?: string }
  | { type: "spinner" }
  | { type: "resolved"; result: PosterResult; sourceKey?: string };

const initialPosterPreviewState: PosterPreviewState = {
  poster: { kind: "none" },
  posterState: "idle",
  sourceKey: null,
  pendingKey: null,
  spinner: false,
};

function posterPreviewReducer(
  state: PosterPreviewState,
  action: PosterPreviewAction,
): PosterPreviewState {
  switch (action.type) {
    case "reset":
      return {
        poster: { kind: "none" },
        posterState: action.posterState,
        sourceKey: null,
        pendingKey: null,
        spinner: false,
      };
    case "loading": {
      const pendingKey = action.sourceKey ?? null;
      // Already loading the SAME request: return the same reference so React
      // bails out of the re-render. Without this, holding ↑/↓ dispatches
      // "loading" on every keystroke and each new object forces an extra
      // render during navigation.
      if (state.posterState === "loading" && state.pendingKey === pendingKey) return state;
      // Preserve previous poster while loading to avoid flash when switching episodes
      return {
        poster: state.poster,
        posterState: "loading",
        sourceKey: state.sourceKey,
        pendingKey,
        spinner: false,
      };
    }
    case "spinner":
      // Only a still-pending fetch may raise the spinner: the arming timer can
      // outlive the resolve it was armed for.
      if (state.spinner || state.posterState !== "loading") return state;
      return { ...state, spinner: true };
    case "resolved": {
      const resolvedKey = action.sourceKey ?? null;
      // Last line of defence against a stale completion. Effect cleanup already
      // cancels the losing fetch, but a burst can settle row B and then let
      // row A's slower fetch land; that result must not paint.
      if (state.pendingKey !== null && resolvedKey !== state.pendingKey) return state;
      return {
        poster: action.result,
        posterState: action.result.kind === "none" ? "unavailable" : "ready",
        sourceKey: resolvedKey,
        pendingKey: state.pendingKey,
        spinner: false,
      };
    }
    default:
      return state;
  }
}

function posterRequestKey(
  url: string | undefined,
  options: {
    readonly rows: number;
    readonly cols: number;
    readonly variant: "preview" | "detail";
    readonly allowKitty: boolean;
    readonly allowSixel: boolean;
    readonly inkEmbedded: boolean;
    readonly placementSlot: PictureSlot | undefined;
    readonly cellPixels?: CellPixels | null;
    readonly fadeInto?: string;
  },
): string | null {
  if (!url) return null;
  return JSON.stringify([
    url,
    options.rows,
    options.cols,
    options.variant,
    options.allowKitty ? "kitty" : "no-kitty",
    options.allowSixel ? "sixel" : "no-sixel",
    options.inkEmbedded ? "ink" : "terminal",
    options.placementSlot ?? "unslotted",
    options.cellPixels,
    options.fadeInto,
  ]);
}

function visiblePosterPreviewState(
  state: PosterPreviewState,
  currentSourceKey: string | null,
): PosterPreviewState {
  if (state.poster.kind !== "sixel" || state.sourceKey === currentSourceKey) return state;
  // Sixel is a framebuffer overlay, so retaining a result from the previous
  // URL/geometry visibly paints stale pixels. Text and Kitty keep their existing
  // warm-transition policy; the overlay path must instead unmount and unregister.
  return {
    poster: { kind: "none" },
    posterState: currentSourceKey === null ? "idle" : "loading",
    sourceKey: state.sourceKey,
    pendingKey: state.pendingKey,
    spinner: false,
  };
}

/**
 * The last picture, cut to a pane that has just become smaller, until the next
 * one arrives. Every cell names its own part of the picture, so the terminal
 * needs nothing new. Colour blocks cannot be cut, and would wrap.
 */
function posterWithin(poster: PosterResult, rows: number, cols: number): PosterResult {
  if (poster.kind === "none" || (poster.rows <= rows && poster.cols <= cols)) return poster;
  if (poster.kind !== "kitty") return poster.kind === "text" ? { kind: "none" } : poster;
  const size = { rows: Math.min(rows, poster.rows), cols: Math.min(cols, poster.cols) };
  if (size.rows <= 0 || size.cols <= 0) return { kind: "none" };
  return {
    ...poster,
    ...size,
    placeholder: buildPlaceholder(poster.imageId, size.rows, size.cols),
  };
}

export function usePosterPreview(
  url: string | undefined,
  {
    rows,
    cols,
    enabled = true,
    debounceMs = 120,
    variant = "preview",
    allowKitty = true,
    allowSixel = true,
    inkEmbedded = false,
    placementSlot,
    fadeInto,
  }: {
    rows: number;
    cols: number;
    enabled?: boolean;
    debounceMs?: number;
    variant?: "preview" | "detail";
    allowKitty?: boolean;
    allowSixel?: boolean;
    inkEmbedded?: boolean;
    /** The place on screen, so an overlay swaps its picture instead of adding one. */
    placementSlot?: PictureSlot;
    /** Fill the pane and fade its edges into this colour. */
    fadeInto?: string;
  },
) {
  const [state, dispatch] = useReducer(posterPreviewReducer, initialPosterPreviewState);
  const measuredCells = useSyncExternalStore(subscribeTerminalCellPixels, getTerminalCellPixels);
  const cellPixels = allowKitty && !inkEmbedded ? measuredCells : null;
  // Bounded delayed retries per requestKey: transient failures (busy machine
  // right after mpv teardown, a TMDB edge blip) used to leave the initials
  // fallback up forever after a single retry. Two attempts with backoff give
  // the blip room to pass without retrying a dead endpoint forever; a
  // successful resolve resets the budget so the next blip can retry again.
  // Failed fetches are never cached, so the retry genuinely refetches.
  const retryBudget = useRef<{ key: string | null; attempts: number }>({
    key: null,
    attempts: 0,
  });
  const [retryToken, bumpRetryToken] = useReducer((token: number) => token + 1, 0);
  const requestKey = posterRequestKey(url, {
    rows,
    cols,
    variant,
    allowKitty,
    allowSixel,
    inkEmbedded,
    placementSlot,
    cellPixels,
    fadeInto,
  });

  useEffect(() => onPicturesLost(bumpRetryToken), []);

  const plain = plainModeEnabled();
  const effectiveEnabled = enabled && !plain;

  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let spinnerTimer: ReturnType<typeof setTimeout> | undefined;

    if (!url || !effectiveEnabled) {
      dispatch({ type: "reset", posterState: url ? "unavailable" : "idle" });
    } else {
      const scheduleRetry = () => {
        const key = requestKey ?? url;
        if (retryBudget.current.key !== key) {
          retryBudget.current = { key, attempts: 0 };
        }
        const attempt = retryBudget.current.attempts;
        if (attempt >= POSTER_RETRY_DELAYS_MS.length) return;
        retryBudget.current.attempts = attempt + 1;
        retryTimer = setTimeout(() => {
          if (!cancelled) bumpRetryToken();
        }, POSTER_RETRY_DELAYS_MS[attempt]);
      };
      const wanted = {
        rows,
        cols,
        variant,
        allowKitty,
        allowSixel,
        inkEmbedded,
        placementSlot,
        fadeInto,
      };
      const cached = isPosterCached(url, wanted);
      const wait = cached && detectImageCapability().renderer === "kitty-native" ? 0 : debounceMs;
      // Defer both the "loading" commit and the fetch until the debounce fires.
      // Dispatching "loading" immediately on enable forced an extra Ink frame on
      // every selection change (rail previews) even when the
      // fetch was about to be cancelled by the next keystroke.
      timer = setTimeout(() => {
        if (cancelled) return;
        dispatch({ type: "loading", sourceKey: requestKey ?? undefined });
        // Arm the spinner only for a genuine cache miss. A cached poster paints on
        // the next frame, so spinning for it would flash on every revisit — the
        // exact "spinner on every navigation move" this policy exists to avoid.
        if (!cached) {
          spinnerTimer = setTimeout(() => {
            if (!cancelled && !abort.signal.aborted) dispatch({ type: "spinner" });
          }, POSTER_SPINNER_DELAY_MS);
        }
        fetchPoster(url, { ...wanted, signal: abort.signal })
          .then((result) => {
            if (cancelled || abort.signal.aborted) return undefined;
            if (result.kind === "none") {
              scheduleRetry();
            } else {
              retryBudget.current = { key: null, attempts: 0 };
            }
            startTransition(() =>
              dispatch({ type: "resolved", result, sourceKey: requestKey ?? undefined }),
            );
            return undefined;
          })
          .catch(() => {
            if (cancelled || abort.signal.aborted) return;
            scheduleRetry();
            startTransition(() => dispatch({ type: "reset", posterState: "unavailable" }));
          })
          // Settled either way: stop the arming timer so a slow-but-successful
          // fetch cannot raise a spinner over an image that already painted.
          .finally(() => {
            if (spinnerTimer !== undefined) clearTimeout(spinnerTimer);
          });
      }, wait);
    }

    return () => {
      cancelled = true;
      abort.abort();
      if (timer !== undefined) clearTimeout(timer);
      if (retryTimer !== undefined) clearTimeout(retryTimer);
      if (spinnerTimer !== undefined) clearTimeout(spinnerTimer);
    };
  }, [
    allowKitty,
    allowSixel,
    cols,
    debounceMs,
    effectiveEnabled,
    fadeInto,
    inkEmbedded,
    placementSlot,
    requestKey,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- bumping retryToken sends the poster again after a failure or Ctrl+L
    retryToken,
    rows,
    url,
    variant,
  ]);

  const visibleState = visiblePosterPreviewState(state, effectiveEnabled ? requestKey : null);
  const poster = useMemo(
    () => posterWithin(visibleState.poster, rows, cols),
    [visibleState.poster, rows, cols],
  );
  const imageId = poster.kind === "kitty" ? poster.imageId : null;
  useEffect(() => (imageId === null ? undefined : showPicture(imageId)), [imageId]);
  return {
    poster,
    posterState: visibleState.posterState,
    spinner: visibleState.spinner,
  };
}

export const __testing = {
  initialPosterPreviewState,
  posterRequestKey,
  posterPreviewReducer,
  visiblePosterPreviewState,
};
