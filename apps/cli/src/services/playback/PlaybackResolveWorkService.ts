import type { StreamInfo } from "@/domain/types";
import { createKeyedJoiner } from "@/infra/concurrency/keyed-joiner";

import {
  PlaybackResolveCoordinator,
  type PlaybackResolveCoordinatorOutput,
} from "./PlaybackResolveCoordinator";
import type {
  PlaybackResolveEvent,
  PlaybackResolveFeedback,
  PlaybackResolveInput,
} from "./PlaybackResolveService";
import {
  buildResolveWorkKey,
  createResolveWorkLedger,
  finalizeResolveWorkLedger,
  recordCacheDecision,
  recordLedgerJoin,
  recordProviderInventoryFacts,
  recordProviderAttempt,
  recordProviderSelectionDecision,
  resolveWorkPurposeForIntent,
  type ResolveBudgetLane,
  type ResolveFreshnessPolicy,
  type ResolveIntentKind,
  type ResolveWorkLedger,
  type ResolveWorkLedgerSnapshot,
} from "./ResolveWorkLedger";

export type PlaybackResolveWorkRequest = {
  readonly intentKind: ResolveIntentKind;
  readonly budgetLane: ResolveBudgetLane;
};

export type PlaybackResolveWorkOutput = PlaybackResolveCoordinatorOutput & {
  readonly workLedger: ResolveWorkLedgerSnapshot;
};

type ResolveCoordinator = Pick<PlaybackResolveCoordinator, "resolve">;

type Consumer = {
  readonly onEvent?: (event: PlaybackResolveEvent) => void;
  readonly onFeedback?: (feedback: PlaybackResolveFeedback) => void;
};

/** What every consumer joined onto one physical resolve shares. */
type ResolveWorkContext = {
  readonly consumers: Set<Consumer>;
  readonly ledger: ResolveWorkLedger;
};

/** How long a head start keeps going after the cursor left, for playback to take over. */
const HAND_OVER_MS = 5_000;

export class PlaybackResolveWorkService {
  /**
   * One physical resolve per work key. Each consumer leaves on its own
   * signal; the last one out aborts the resolve with its reason, which the
   * commit policy reads to tell "user backed out, keep the warm result" from
   * "deadline/fallback, discard".
   */
  private readonly inFlight = createKeyedJoiner<PlaybackResolveWorkOutput, ResolveWorkContext>();

  private recoveryNumber = 0;
  /** The head start still running after its reader left. There is at most one. */
  private leftRunning: { readonly key: string; readonly stop: () => void } | null = null;

  constructor(
    private readonly coordinator: ResolveCoordinator,
    private readonly options: {
      readonly onCompletedLedger?: (ledger: ResolveWorkLedgerSnapshot) => void;
      /**
       * Live addon availability — read per join so a resolve started while
       * addons were on is never joined by a caller arriving after a disable.
       * In-flight work itself is not cancelled by this; the key only gates
       * new joiners.
       */
      readonly stremioAddonsAvailable?: () => boolean;
      /** Test seam: runs `run` after `ms` and returns how to call it off. */
      readonly startTimer?: (run: () => void, ms: number) => () => void;
    } = {},
  ) {}

  async resolve(
    input: PlaybackResolveInput,
    request: PlaybackResolveWorkRequest,
  ): Promise<PlaybackResolveWorkOutput> {
    const freshnessPolicy = freshnessPolicyForInput(input);
    const identity = {
      title: input.title,
      episode: input.episode,
      mode: input.mode,
      providerId: input.providerId,
      audioPreference: input.audioPreference,
      subtitlePreference: input.subtitlePreference,
      qualityPreference: input.qualityPreference,
      startupPriority: input.startupPriority,
      selectedSourceId: input.selectedSourceId,
      selectedStreamId: input.selectedStreamId,
      purpose: resolveWorkPurposeForIntent(request.intentKind),
      freshnessPolicy,
    } as const;
    // A retry must never inherit a reader that can still return a failed URL.
    // Use a private sequence number so signed URLs stay out of work keys.
    // A manual request can only play its own provider. A switch must give
    // that provider the first attempt, even when a prefetch is racing.
    const selection =
      input.recoveryMode === "manual" ? ":manual" : input.keepPrimaryFirst ? ":pinned" : "";
    const resolveWorkKey =
      buildResolveWorkKey(identity) +
      selection +
      (input.blockedStreamUrls?.length || input.failedStartupProviders?.length
        ? ":retry:" + ++this.recoveryNumber
        : "");
    // Downloads never touch addons either way; for the rest, availability at
    // join time is part of the key so post-disable callers start fresh work.
    const joinKey =
      (this.options.stremioAddonsAvailable?.() ?? false) && request.intentKind !== "download"
        ? `${resolveWorkKey}:addons`
        : resolveWorkKey;
    if (this.leftRunning && this.leftRunning.key !== joinKey) this.leftRunning.stop();
    const readerSignal =
      request.intentKind === "prefetch" && request.budgetLane === "background"
        ? this.outlive(input.signal, joinKey)
        : input.signal;
    const consumer: Consumer = { onEvent: input.onEvent, onFeedback: input.onFeedback };

    return this.inFlight
      .join(
        joinKey,
        (signal, { consumers, ledger }) => {
          const physicalInput: PlaybackResolveInput = {
            ...input,
            // Downloads never use addons — the warning the user accepted says
            // so, and DownloadService refuses the resulting artifacts anyway.
            ...(request.intentKind === "download" ? { excludeStremioAddons: true } : null),
            signal,
            onEvent: (event) => {
              recordResolveEvent(ledger, event);
              for (const waiting of consumers) waiting.onEvent?.(event);
            },
            onFeedback: (feedback) => {
              for (const waiting of consumers) waiting.onFeedback?.(feedback);
            },
          };
          return this.coordinator.resolve(physicalInput).then((output) => {
            if (output.cacheStatus === "prefetched") recordCacheDecision(ledger, "prefetched");
            if (output.stream?.providerResolveResult) {
              recordProviderInventoryFacts(ledger, output.stream.providerResolveResult);
            }
            const workLedger = finalizeResolveWorkLedger(
              ledger,
              output.stream ? "resolved" : signal.aborted ? "cancelled" : "unavailable",
            );
            this.options.onCompletedLedger?.(workLedger);
            return { ...output, workLedger };
          });
        },
        {
          signal: readerSignal,
          context: () => ({
            consumers: new Set<Consumer>(),
            ledger: createResolveWorkLedger({
              identity,
              intent: request.intentKind,
              budgetLane: request.budgetLane,
            }),
          }),
          onJoin: ({ consumers, ledger }, role) => {
            if (role === "follower") {
              recordLedgerJoin(ledger, {
                intent: request.intentKind,
                budgetLane: request.budgetLane,
              });
            }
            consumers.add(consumer);
            return () => consumers.delete(consumer);
          },
        },
      )
      .catch((error) => {
        // A consumer that left sees one AbortError shape, whatever reason it
        // aborted with; the reason itself travels to the physical resolve.
        if (input.signal.aborted) throw abortError();
        throw error;
      });
  }

  /**
   * Pressing Enter ends the head start and asks for the same stream a moment
   * later. Ending it at once would throw the work away, so it runs on briefly
   * and playback joins it. Asking for anything else stops it.
   */
  private outlive(reader: AbortSignal, key: string): AbortSignal {
    if (reader.aborted) return reader;
    const work = new AbortController();
    reader.addEventListener(
      "abort",
      () => {
        // A worded reason, such as "shutdown", means stop now.
        if (typeof reader.reason === "string") {
          work.abort(reader.reason);
          return;
        }
        const startTimer =
          this.options.startTimer ??
          ((run, ms) => {
            const timer = setTimeout(run, ms);
            timer.unref?.();
            return () => clearTimeout(timer);
          });
        const stop = () => {
          cancelTimer();
          if (this.leftRunning === entry) this.leftRunning = null;
          work.abort(reader.reason);
        };
        const cancelTimer = startTimer(stop, HAND_OVER_MS);
        const entry = { key, stop };
        this.leftRunning?.stop();
        this.leftRunning = entry;
      },
      { once: true },
    );
    return work.signal;
  }

  async prefetch(
    input: Omit<PlaybackResolveInput, "prefetchedStream">,
    request: Omit<PlaybackResolveWorkRequest, "intentKind"> & { readonly intentKind?: "prefetch" },
  ): Promise<{
    readonly stream: StreamInfo;
    readonly providerId: string;
    readonly cacheProvenance: PlaybackResolveCoordinatorOutput["cacheProvenance"];
  } | null> {
    const output = await this.resolve(input, {
      budgetLane: request.budgetLane,
      intentKind: request.intentKind ?? "prefetch",
    });
    if (!output.stream) return null;
    return {
      stream: { ...output.stream, cacheProvenance: output.cacheProvenance },
      providerId: output.providerId,
      cacheProvenance: output.cacheProvenance,
    };
  }
}

function freshnessPolicyForInput(input: PlaybackResolveInput): ResolveFreshnessPolicy {
  if (input.preferFreshStream === true) return "force-fresh";
  if (input.forceHealthCheck === true) return "validate-before-use";
  return "trust-fresh";
}

function recordResolveEvent(ledger: ResolveWorkLedger, event: PlaybackResolveEvent): void {
  switch (event.type) {
    case "cache-hit":
      recordCacheDecision(ledger, "hit");
      return;
    case "cache-miss":
      recordCacheDecision(ledger, "miss");
      return;
    case "cache-stale":
      recordCacheDecision(ledger, "stale");
      return;
    case "cache-hit-validated":
      recordCacheDecision(ledger, "validated");
      return;
    case "source-inventory-hit":
      recordCacheDecision(ledger, "inventory-hit");
      return;
    case "fresh-source-failed-using-cache":
      recordCacheDecision(ledger, "fresh-failed-cache-fallback");
      return;
    case "attempt":
      recordProviderAttempt(ledger, {
        providerId: event.providerId,
        attempt: event.attempt,
        maxAttempts: event.maxAttempts,
      });
      return;
    case "failure":
      recordProviderAttempt(ledger, {
        providerId: event.providerId,
        attempt: event.attempt,
        maxAttempts: event.maxAttempts,
        outcome: "failure",
        issueClass: event.issue,
      });
      return;
    case "selection-decision":
      recordProviderSelectionDecision(ledger, event.decision);
      return;
    case "cache-health-check":
    case "recovery-decision":
    case "provider-resolve-started":
      return;
  }
}

function abortError(): DOMException {
  return new DOMException("Resolve consumer aborted", "AbortError");
}
