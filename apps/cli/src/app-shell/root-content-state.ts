import { clearRootContentTransitionFrame } from "@/app-shell/shell-screen-clear";
import type { SessionState } from "@/domain/session/SessionState";
import type { ReactElement } from "react";
import { createElement, Fragment, useSyncExternalStore } from "react";

import { plainTimerAllowed } from "./plain-mode";
import { resolveRootShellSurface, type RootShellSurface } from "./root-shell-state";

export type RootContentKind = "browse" | "loading" | "playback" | "post-playback" | "picker";

export type RootContentSession = {
  id: number;
  kind: RootContentKind;
  element: ReactElement;
  /** Optional AppHeader pill when kind alone is too vague (e.g. picker → Stats). */
  headerLabel?: string;
  /**
   * The content reports this machine's capabilities itself (setup's verdict),
   * so the shell's capability strip would repeat it and push the frame taller
   * than the terminal.
   */
  ownsMachineVerdict?: boolean;
};

type MountedRootContent<TResult> = {
  close: (value: TResult) => void;
  result: Promise<TResult>;
};

const rootContentSubscribers = new Set<() => void>();
let rootContentSession: RootContentSession | null = null;
let rootContentNextId = 1;

type PendingRootContentMount = {
  readonly sessionId: number;
  readonly settle: (value: unknown) => void;
  readonly fallbackValue: unknown;
  /**
   * Resolves the mount when another session displaces it. Distinct from
   * `fallbackValue` so the caller can tell "evicted" from "cancelled" —
   * browse uses it to remount rather than report a user cancel.
   */
  readonly displacedValue: unknown;
};

const pendingRootContentMounts = new Set<PendingRootContentMount>();

function notifyRootContentSubscribers() {
  for (const subscriber of rootContentSubscribers) {
    subscriber();
  }
}

export function getRootContentSession(): RootContentSession | null {
  return rootContentSession;
}

export function subscribeRootContentSession(subscriber: () => void): () => void {
  rootContentSubscribers.add(subscriber);
  return () => {
    rootContentSubscribers.delete(subscriber);
  };
}

/**
 * How long a screen that has finished stays painted while the next one is
 * prepared. Changing lane or starting a title used to show an empty terminal
 * for that moment. The next screen replaces it at once.
 */
const HOLD_LAST_SCREEN_MS = 300;

/** What the shell paints: the live session, or the one that just finished. */
let paintedSession: RootContentSession | null = null;
let releaseHeldScreen: ReturnType<typeof setTimeout> | null = null;

function setRootContentSession(session: RootContentSession | null, hold = false): void {
  rootContentSession = session;
  if (releaseHeldScreen) clearTimeout(releaseHeldScreen);
  releaseHeldScreen = null;
  if (session || !hold || !plainTimerAllowed("functional")) {
    paintedSession = session;
  } else {
    releaseHeldScreen = setTimeout(() => {
      releaseHeldScreen = null;
      paintedSession = null;
      notifyRootContentSubscribers();
    }, HOLD_LAST_SCREEN_MS);
    releaseHeldScreen.unref?.();
  }
  notifyRootContentSubscribers();
}

export function useRootContentSession(): RootContentSession | null {
  return useSyncExternalStore(
    subscribeRootContentSession,
    () => paintedSession,
    () => paintedSession,
  );
}

export function clearRootContentSession(): void {
  setRootContentSession(null);
}

/** Resolve any blocked `mountRootContent` promises during Ink teardown. */
export function forceSettleAllRootContent(_reason: string): void {
  for (const mount of pendingRootContentMounts) {
    mount.settle(mount.fallbackValue);
  }
  pendingRootContentMounts.clear();
  setRootContentSession(null);
}

export function forceCloseRootContent<TResult>(value: TResult): boolean {
  if (!rootContentSession) return false;
  const mount = [...pendingRootContentMounts].find(
    (candidate) => candidate.sessionId === rootContentSession?.id,
  );
  if (!mount) return false;
  mount.settle(value);
  return true;
}

/**
 * Park until no foreign session holds the root content slot. A detached
 * overlay workflow (`void runRootWorkflowSafely`) mounts its picker as root
 * content while SearchPhase's loop is already mid-flight — remounting browse
 * over a live picker would evict and cancel it before the user can act.
 * Browse counts as free: a stale browse session is only ever displaced by the
 * same owner that mounted it.
 */
export function waitForRootContentSlot(signal?: AbortSignal): Promise<void> {
  const slotFree = () => {
    const session = rootContentSession;
    return session === null || session.kind === "browse";
  };
  // An already-aborted signal never fires "abort" again — check before
  // subscribing or the wait parks until the slot frees on its own.
  if (slotFree() || signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = () => {
      unsubscribe();
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const unsubscribe = subscribeRootContentSession(() => {
      if (slotFree()) finish();
    });
    signal?.addEventListener("abort", finish, { once: true });
  });
}

/**
 * Settle the mounted session with its own fallback value — the polite close
 * for sessions whose result type the caller does not know (a picker displaced
 * by a palette launch resolves "cancelled", browse resolves "cancelled",
 * post-play resolves "quit"). Returns false when nothing is mounted.
 */
export function settleRootContentSessionWithFallback(): boolean {
  if (!rootContentSession) return false;
  const mount = [...pendingRootContentMounts].find(
    (candidate) => candidate.sessionId === rootContentSession?.id,
  );
  if (!mount) return false;
  mount.settle(mount.fallbackValue);
  return true;
}

export type ResolvedRootContent =
  | { readonly kind: "idle" }
  | { readonly kind: "error" }
  | { readonly kind: "playback" }
  | { readonly kind: "mounted"; readonly session: RootContentSession }
  | { readonly kind: "overlay-over-mounted"; readonly session: RootContentSession }
  | { readonly kind: "overlay" };

/**
 * Kinds allowed to stay mounted (hidden, not torn down) beneath a root-owned
 * overlay. Browse and post-playback carry local UI state worth preserving;
 * picker/loading sessions are short-lived promises that are safe to keep
 * fully hidden behind a plain overlay surface instead.
 */
export function isRetainableRootContentKind(kind: RootContentKind): boolean {
  return kind === "browse" || kind === "post-playback";
}

export function resolveRootContentFromSession(
  state: SessionState,
  {
    rootContent,
    hasMountedScreen = false,
  }: {
    readonly rootContent: RootContentSession | null;
    readonly hasMountedScreen?: boolean;
  },
): ResolvedRootContent {
  const surface = resolveRootShellSurface(state, {
    hasRootContent: Boolean(rootContent),
    hasMountedScreen,
    rootContentKind: rootContent?.kind,
  });
  return resolvedRootContentFromSurface(surface, rootContent);
}

export function resolvedRootContentFromSurface(
  surface: RootShellSurface,
  rootContent: RootContentSession | null,
): ResolvedRootContent {
  switch (surface) {
    case "error":
      return { kind: "error" };
    case "playback":
      return { kind: "playback" };
    case "root-content":
      return rootContent ? { kind: "mounted", session: rootContent } : { kind: "idle" };
    case "root-overlay":
      return rootContent && isRetainableRootContentKind(rootContent.kind)
        ? { kind: "overlay-over-mounted", session: rootContent }
        : { kind: "overlay" };
    case "mounted-screen":
    case "idle":
    default:
      return { kind: "idle" };
  }
}

export function mountRootContent<TResult>({
  kind,
  renderContent,
  fallbackValue,
  displacedValue,
  headerLabel,
  ownsMachineVerdict = false,
}: {
  kind: RootContentKind;
  renderContent: (finish: (value: TResult) => void) => ReactElement;
  fallbackValue: TResult;
  /** Resolves the session if another mount displaces it; defaults to fallbackValue. */
  displacedValue?: TResult;
  headerLabel?: string;
  ownsMachineVerdict?: boolean;
}): MountedRootContent<TResult> {
  const sessionId = rootContentNextId++;
  let settled = false;
  let resolveResult!: (value: TResult) => void;

  const result = new Promise<TResult>((resolve) => {
    resolveResult = resolve;
  });

  let settle!: (value: TResult) => void;
  const pendingMount: PendingRootContentMount = {
    sessionId,
    settle: (value) => settle(value as TResult),
    fallbackValue,
    displacedValue: displacedValue ?? fallbackValue,
  };

  settle = (value: TResult) => {
    if (settled) return;
    settled = true;
    pendingRootContentMounts.delete(pendingMount);

    if (rootContentSession?.id === sessionId) {
      setRootContentSession(null, isRetainableRootContentKind(kind));
    }

    resolveResult(value);
  };

  pendingRootContentMounts.add(pendingMount);

  const displacedSessionId =
    rootContentSession !== null && rootContentSession.id !== sessionId
      ? rootContentSession.id
      : null;
  if (displacedSessionId !== null) {
    clearRootContentTransitionFrame();
  }

  setRootContentSession({
    id: sessionId,
    kind,
    // Keyed: the finished screen is still painted when the next one mounts, and
    // two browse screens in a row must not share their state.
    element: createElement(Fragment, { key: sessionId }, renderContent(settle)),
    ...(headerLabel ? { headerLabel } : null),
    ownsMachineVerdict,
  });

  if (displacedSessionId !== null) {
    // A displaced session's `result` promise must still resolve — its owner
    // awaits it, and leaving it parked strands whatever phase was waiting
    // (e.g. a SearchPhase browse remount evicted by a picker that a detached
    // overlay workflow mounts afterwards). Teardown already resolves pending
    // mounts with their fallbackValue; replacement gets the same treatment.
    // Runs after the new session installs so the displaced mount's own
    // session-clear is a no-op and subscribers never see a null frame.
    //
    // Scoped to the mount this call displaced: subscriber notification above
    // is synchronous, so a subscriber may itself mount a session that already
    // displaced this one — settling every foreign mount here would evict that
    // newer session right after it won the slot.
    for (const mount of pendingRootContentMounts) {
      if (mount.sessionId === displacedSessionId) {
        // Settle deletes only the mount being iterated — safe during for…of.
        mount.settle(mount.displacedValue);
      }
    }
  }

  return {
    close: (value) => settle(value),
    result,
  };
}
