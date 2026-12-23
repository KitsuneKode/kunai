import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { forceSettleAllRootContent } from "@/app-shell/root-content-state";
/**
 * L2 agent driver — mounts the REAL root shell (`AppRoot`) plus the REAL
 * session loop (`SessionController.run`) against a REAL container on a
 * throwaway, seeded profile, then lets a test (or `agent:drive`) type
 * keystrokes and assert both the rendered frame and the SQLite backend in one
 * run. This is the harness that unblocks plan 010: the failure class it
 * catches is the silent no-op — a flag parsed and dropped, a setting persisted
 * and ignored — which no unit test can see because each half works alone.
 *
 * Why the controller matters: `AppRoot` alone renders only the idle welcome —
 * `SearchPhase` is what mounts `BrowseShell` into the root via
 * `mountRootContent`. Running `controller.run({})` puts the actual phase
 * machine in the loop, so every surface is reached the way a user reaches it:
 * by typing.
 *
 * What it deliberately is NOT: the shipped binary. `main.ts` owns argv parsing,
 * the setup gate, stdinManager/alt-screen, signal handling, and the shutdown
 * coordinator. The driver binds the shutdown-request bridge itself (without
 * one, a Ctrl+C in the shell would `process.kill` the test runner — see
 * shutdown-request.ts:36). L2 asks "is it wired?"; L3 (tmux-session.ts) asks
 * "does it work for a user?".
 *
 * Isolation contract (enforced, not conventional):
 *  - exactly one live session per process — a second createAgentSession throws;
 *  - env mutations are undone in LIFO order on dispose (storage root, KUNAI_*,
 *    PATH) — the session profile is a throwaway root, never the developer's
 *    real profile;
 *  - dispose order is fixed: settle session loop → unmount Ink → release the
 *    player and its IPC → close DBs → undo env → delete profile;
 *  - relaunch() is a fresh container on that same profile. It disposes the
 *    old one completely, then boots again. beforeMount does not re-run.
 */
import { clearDiscoveryListCache } from "@/app/discover/discovery-lists";
import type { SessionBootstrap, SessionController } from "@/app/session/SessionController";
import type { ShutdownIntent } from "@/app/session/shutdown-coordinator";
import { bindShutdownRequestHandler } from "@/app/session/shutdown-request";
import type { Container } from "@/container";
import { disposeContainer } from "@/container/dispose-container";
import type { SessionState } from "@/domain/session/SessionState";
import { clearTmdbSessionCache } from "@/services/catalog/tmdb-proxy";
import { createElement } from "react";

import { render, stripAnsi, type RenderHandle } from "../harness/render-capture";
import { applyStorageRootEnv } from "../helpers/storage-env";
import {
  createIsolatedCliProfile,
  disposeIsolatedCliProfile,
  type IsolatedCliProfile,
} from "../integration/helpers/isolated-container";
import { waitUntil } from "../support/wait-until";
import { K, keyLabel } from "./keys";
import {
  createProfileInspector,
  diffSnapshots,
  type ProfileDelta,
  type ProfileInspector,
  type ProfileSnapshot,
} from "./profile-inspector";
import { onboardedConfig } from "./seed";

const CLI_ROOT = resolve(import.meta.dirname, "../..");
const FIXTURE_PROVIDER = resolve(CLI_ROOT, "src/app/compiled-smoke/fixture-provider.ts");
const FAKE_MPV_BIN = resolve(CLI_ROOT, "test/integration/helpers/fake-mpv-bin.ts");

export type AgentSessionSeed = "onboarded" | "fresh" | Record<string, unknown>;

export interface AgentSessionOptions {
  /** Temp-dir label; also prefixes the evidence dir name. */
  readonly label?: string;
  readonly columns?: number;
  readonly rows?: number;
  /**
   * `"onboarded"` (default) writes a completed-setup config with analytics
   * explicitly declined — the state a returning user is in. `"fresh"` writes
   * nothing: on a TTY that is a first session (a real user path, and
   * one explicit scenario). A record is written verbatim as config.json.
   */
  readonly seed?: AgentSessionSeed;
  /**
   * `"smoke"` (default) loads fixture providers through the real env gate.
   * `"production"` keeps the fixture catalog but loads the bundled roster, for
   * surfaces that read real manifests (the provider picker). It is for looking
   * at providers, never for resolving through them — that would be live network.
   */
  readonly providers?: "smoke" | "production" | "none";
  /** `"fake"` PATH-shims the fake mpv so playback flows can run in-process. */
  readonly mpv?: "fake" | "none";
  readonly fakeMpvMode?: "normal" | "fail-pre-loaded" | "hold" | "die-mid-stream";
  /** Record a step journal (frame + DB delta per event) for evidence bundles. */
  readonly recordEvidence?: boolean;
  readonly extraEnv?: Record<string, string>;
  /**
   * `"off"` (default) rejects every `fetch` to a non-loopback host, so a drive
   * is reproducible and never depends on today's catalog or provider. The
   * rejected hosts are kept on `blockedHosts()` — a drive that needed one
   * proves a path the fixture does not cover. `"live"` lets requests through;
   * a result from a live drive is a dated observation, not a regression proof.
   */
  readonly network?: "off" | "live";
  /** Bootstrap input for the first session loop, mirroring main.ts startup flags. */
  readonly bootstrap?: SessionBootstrap;
  /**
   * Seed backend state through the real repositories after the container
   * opens and before the shell mounts, so the first frame reads it — the
   * state a returning user boots into.
   *
   * Runs on the first boot only. `relaunch()` builds a fresh container on
   * the same profile and does not call this again: a real process restart
   * would not re-seed, and re-running it would hide a profile that failed
   * to survive.
   */
  readonly beforeMount?: (input: {
    readonly container: Container;
    readonly profile: IsolatedCliProfile;
  }) => void | Promise<void>;
}

export interface JournalEntry {
  readonly step: number;
  readonly kind: "boot" | "press" | "wait" | "note" | "quit" | "relaunch" | "forced-stop";
  readonly label: string;
  readonly frame: string;
  /** DB delta introduced by this step vs the previous journal entry. */
  readonly dbDelta: Record<string, { added: number; removed: number }>;
}

export interface AgentSession {
  readonly profile: IsolatedCliProfile;
  readonly journal: readonly JournalEntry[];
  /** Enqueue keystrokes; each argument is one input chunk (see keys.ts). */
  press(...keys: string[]): void;
  /** Resolve when `pred` holds on the current frame; throws after a budget. */
  waitForFrame(pred: (frame: string) => boolean, label?: string, timeoutMs?: number): Promise<void>;
  /** Resolve when the frame is unchanged across consecutive polls. */
  waitSettled(): Promise<void>;
  frame(): string;
  frames(): readonly string[];
  inspect(): ProfileInspector;
  /**
   * Bounded poll on BACKEND state (config.json, SQLite) — the deferred-writer
   * counterpart to waitForFrame. config.save() debounces ~300ms and progress
   * writes land on their own schedule; a point read right after a frame settles
   * races them. Poll the committed state instead of sleeping fixed durations.
   */
  waitForBackend(
    pred: (inspect: ProfileInspector) => boolean,
    label?: string,
    timeoutMs?: number,
  ): Promise<void>;
  /** Full-table snapshot for the DB-diff oracle. */
  snapshot(): ProfileSnapshot;
  diffSince(before: ProfileSnapshot): ProfileDelta;
  note(text: string): void;
  /**
   * Quit through the shell's own path, dispose that container (player, IPC,
   * databases, timers), and boot a new one on the same profile directory.
   * `beforeMount` does not run again. A second call while one relaunch is
   * in flight waits for the first instead of disposing twice. L3's
   * `relaunch` is the real-process version of the same idea.
   */
  relaunch(): Promise<void>;
  /**
   * Times `disposeContainer` was entered for each container this session
   * retired, oldest first. One relaunch then `dispose()` is `[1, 1]`:
   * the old container once, then the one left live once.
   */
  containerDisposalCounts(): readonly number[];
  /** True after the session loop exited (quit path taken or relaunch pending). */
  quitRequested(): ShutdownIntent | null;
  /** Analytics contract self-check: no installId, analytics not enabled. */
  assertPrivacyClean(): void;
  /** Hosts a `network: "off"` session refused, in first-seen order. */
  blockedHosts(): readonly string[];
  /**
   * The session state the shell renders from. Read it when a frame cannot
   * witness a fact on its own, such as a header that has not repainted yet.
   */
  sessionState(): SessionState;
  dispose(): Promise<void>;
}

// ---------------------------------------------------------------------------
// One live session per process — enforced, not conventional.
// ---------------------------------------------------------------------------

let activeSession: { label: string } | null = null;

/** Restore-on-dispose for arbitrary env keys, mirroring applyStorageRootEnv. */
function applyEnv(vars: Record<string, string>): () => void {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(vars)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

const SETTLE_POLLS = 3;
const SETTLE_TIMEOUT_MS = 10_000;
const SESSION_STOP_TIMEOUT_MS = 15_000;

/**
 * The session loop is the app's own async orchestrator: SearchPhase dispatches
 * state updates from promises, not from inside `act()`. React 19 logs
 * "An update to X inside a test was not wrapped in act(...)" for every one —
 * advisory only: Ink still commits the frame synchronously, so capture is
 * correct; the warning exists to force test hygiene, which the driver already
 * provides through waitForFrame/waitSettled predicates. Swallow ONLY this exact
 * warning for the session's lifetime so `agent:drive` output stays readable —
 * every other console.error passes through untouched.
 */
// React logs the printf-format string: args[0] contains "%s", not the name.
const ACT_WARNING_RE = /^An update to %s inside a test was not wrapped in act/;
function installActWarningFilter(): () => void {
  const original = console.error;
  console.error = (...args: unknown[]) => {
    if (typeof args[0] === "string" && ACT_WARNING_RE.test(args[0])) return;
    original.apply(console, args);
  };
  return () => {
    console.error = original;
  };
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** True for a URL the hermetic network guard lets through: loopback only. */
export function isLoopbackUrl(url: URL): boolean {
  return LOOPBACK_HOSTS.has(url.hostname) || url.hostname.startsWith("127.");
}

/**
 * Replace `globalThis.fetch` with one that rejects non-loopback requests the
 * way an unreachable network does, so the app's own offline and failure paths
 * run. Loopback stays open for the real-mpv media server.
 *
 * Always wraps `nativeFetch` — the fetch captured when the session started —
 * so a relaunch reapplies the guard without nesting one guard inside another.
 */
function installNetworkGuard(blocked: Set<string>, nativeFetch: typeof fetch): void {
  const guarded = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const raw = input instanceof Request ? input.url : String(input);
    let url: URL | null = null;
    try {
      url = new URL(raw);
    } catch {
      url = null;
    }
    if (url && !isLoopbackUrl(url)) {
      blocked.add(url.host);
      // The exact shape Bun's fetch rejects with when the host is unreachable,
      // so connectivity classifies it as offline just as on a machine with no
      // network.
      const error = new TypeError(
        "ECONNREFUSED: Unable to connect. Is the computer able to access the url?",
      );
      return Promise.reject(
        Object.assign(error, { code: "ECONNREFUSED", errno: 0, path: url.href }),
      );
    }
    return nativeFetch(input, init);
  };
  // `fetch.preconnect` is a property of Bun's fetch; copying it across keeps
  // the guarded function a full `typeof fetch`.
  globalThis.fetch = Object.assign(guarded, { preconnect: nativeFetch.preconnect });
}

type ContainerBootHooks = {
  readonly blockedHosts: Set<string>;
  readonly nativeFetch: typeof fetch;
  /**
   * First boot passes true. Relaunch passes false: a real process restart
   * would not re-seed, and running `beforeMount` again would hide a profile
   * that failed to survive.
   */
  readonly runBeforeMount: boolean;
};

/**
 * Build one container the way the first boot does, so relaunch cannot drift
 * from it. The caller has already applied the session env (compiled-smoke
 * fixture path, fake-mpv PATH) and seeded config.json; this reloads the
 * provider and search overrides, reapplies the loopback fetch guard, and
 * initializes session state. It does not mount Ink.
 */
async function bootContainer(
  options: AgentSessionOptions,
  profile: IsolatedCliProfile,
  hooks: ContainerBootHooks,
): Promise<Container> {
  if ((options.network ?? "off") === "off") {
    installNetworkGuard(hooks.blockedHosts, hooks.nativeFetch);
  }

  let providerModulesOverride;
  let searchServiceDefinitions;
  if ((options.providers ?? "smoke") === "smoke") {
    const { loadCompiledSmokeProviderOverride, loadCompiledSmokeSearchDefinitions } =
      await import("@/container/compiled-smoke-provider-override");
    [providerModulesOverride, searchServiceDefinitions] = await Promise.all([
      loadCompiledSmokeProviderOverride(),
      loadCompiledSmokeSearchDefinitions(),
    ]);
  }
  if (options.providers === "production") {
    ({ searchServiceDefinitions } = await import(FIXTURE_PROVIDER));
  }

  const { createContainer } = await import("@/container");
  const container = await createContainer({ providerModulesOverride, searchServiceDefinitions });
  try {
    // Mirror main.ts: the rendered shell and the phase loop must read the same
    // loaded profiles, rather than the state manager's constructor placeholders.
    container.stateManager.initialize(
      container.config.provider,
      container.config.animeProvider,
      {
        anime: container.config.animeLanguageProfile,
        series: container.config.seriesLanguageProfile,
        movie: container.config.movieLanguageProfile,
      },
      container.config.youtubeProvider,
    );
    if (hooks.runBeforeMount) {
      await options.beforeMount?.({ container, profile });
    }
    return container;
  } catch (error) {
    await disposeContainer(container);
    throw error;
  }
}

// Polling uses a plain sleep, NOT an act()-wrapped one: updates arrive from
// the app's own async orchestrator (they commit to CaptureStdout regardless of
// act), and an async act() scope held open across a sleep serializes the
// React act queue against a continuously-running session loop.
async function pollSleep(ms: number): Promise<void> {
  await Bun.sleep(ms);
}

export async function createAgentSession(options: AgentSessionOptions): Promise<AgentSession> {
  if (activeSession) {
    throw new Error(
      `createAgentSession: a session ("${activeSession.label}") is already live. ` +
        `One session per process — process env and root-content globals are shared.`,
    );
  }
  const sessionLabel = options.label ?? "agent-session";
  activeSession = { label: sessionLabel };

  const cleanups: Array<() => void> = [];
  cleanups.push(installActWarningFilter());
  // Process-wide lists would hand one session's picks to the next.
  clearDiscoveryListCache();
  clearTmdbSessionCache();
  const nativeFetch = globalThis.fetch;
  const blockedHosts = new Set<string>();
  if ((options.network ?? "off") === "off") {
    cleanups.push(() => {
      globalThis.fetch = nativeFetch;
    });
  }
  let unbindShutdown: (() => void) | null = null;
  let handle: RenderHandle | null = null;
  let container: Container | null = null;
  let profile: IsolatedCliProfile | null = null;
  const journal: JournalEntry[] = [];
  let lastSnapshot: ProfileSnapshot | null = null;
  let disposed = false;

  const record = options.recordEvidence ?? false;

  const takeSnapshot = (): ProfileSnapshot => {
    if (!profile) return new Map();
    return createProfileInspector(profile.paths).snapshot();
  };

  const deltaSummary = (delta: ProfileDelta): JournalEntry["dbDelta"] => {
    const out: JournalEntry["dbDelta"] = {};
    for (const [table, d] of delta) {
      out[table] = { added: d.added.length, removed: d.removed.length };
    }
    return out;
  };

  const pushJournal = (kind: JournalEntry["kind"], label: string, frame: string): void => {
    if (!record) return;
    const snap = takeSnapshot();
    const delta = lastSnapshot ? diffSnapshots(lastSnapshot, snap) : new Map();
    lastSnapshot = snap;
    journal.push({ step: journal.length, kind, label, frame, dbDelta: deltaSummary(delta) });
  };

  // A bare "timed out" leaves CI failures undiagnosable — a wait expiring on a
  // slower or differently-shaped runner must show what the harness actually
  // saw: the last rendered frame, the step journal tail, and the fake-mpv
  // evidence file (absence proves the shim never spawned).
  const timeoutContext = (): string => {
    const parts: string[] = [];
    try {
      const last = frame();
      parts.push(`Last frame:\n${last.length > 0 ? last : "(empty — nothing rendered)"}`);
    } catch {
      parts.push("Last frame: (unavailable — session not mounted)");
    }
    if (journal.length > 0) {
      const tail = journal
        .slice(-6)
        .map((entry) => `  ${entry.step} ${entry.kind} ${entry.label}`)
        .join("\n");
      parts.push(`Journal tail:\n${tail}`);
    }
    if (options.mpv === "fake" && profile) {
      const evidencePath = join(profile.rootDir, "fake-mpv-evidence.jsonl");
      if (existsSync(evidencePath)) {
        const lines = readFileSync(evidencePath, "utf8").trim().split("\n");
        parts.push(`fake-mpv evidence tail:\n${lines.slice(-10).join("\n")}`);
      } else {
        parts.push("fake-mpv evidence: (missing — the PATH-shimmed mpv never ran)");
      }
    }
    return parts.join("\n");
  };

  const withTimeoutContext = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      if (error instanceof Error && /timed out/.test(error.message)) {
        throw new Error(`${error.message}\n\n${timeoutContext()}`, { cause: error });
      }
      throw error;
    }
  };

  const runCleanups = () => {
    while (cleanups.length > 0) cleanups.pop()?.();
  };

  const columns = options.columns ?? 100;
  const rows = options.rows ?? 30;

  try {
    profile = createIsolatedCliProfile(sessionLabel);
    cleanups.push(applyStorageRootEnv(profile.rootDir));

    for (const [key, value] of Object.entries(options.extraEnv ?? {})) {
      if (key in profile.env && value !== profile.env[key]) {
        throw new Error(`cannot override isolated profile env: ${key}`);
      }
    }

    // Deterministic-shell env. Seeded BEFORE the container import so the
    // first config read already sees the onboarded state.
    const seed = options.seed ?? "onboarded";
    if (seed !== "fresh") {
      const config = seed === "onboarded" ? onboardedConfig() : seed;
      writeFileSync(profile.paths.configPath, `${JSON.stringify(config)}\n`);
    }

    const env: Record<string, string> = {
      TERM: "xterm-256color",
      INK_SCREEN_READER: "false",
      KUNAI_POSTER: "0",
      KUNAI_REDUCED_MOTION: "1",
      KUNAI_DISABLE_EXTERNAL_URL: "1",
      NO_COLOR: "1",
      ...options.extraEnv,
    };

    if ((options.providers ?? "smoke") === "smoke") {
      env.KUNAI_COMPILED_SMOKE = "1";
      env.KUNAI_COMPILED_SMOKE_FIXTURE = FIXTURE_PROVIDER;
    }

    if (options.mpv === "fake") {
      const shimDir = join(profile.rootDir, "shim");
      mkdirSync(shimDir, { recursive: true });
      const bunBin = Bun.which("bun") ?? "bun";
      writeFileSync(
        join(shimDir, "mpv"),
        `#!/bin/sh\nexec ${JSON.stringify(bunBin)} ${JSON.stringify(FAKE_MPV_BIN)} "$@"\n`,
        { mode: 0o755 },
      );
      // extraEnv.PATH merges AFTER the shim dir — a plain env.PATH assignment
      // would silently drop it.
      env.PATH = `${shimDir}:${options.extraEnv?.PATH ?? process.env.PATH ?? "/usr/bin:/bin"}`;
      env.KUNAI_FAKE_MPV_EVIDENCE = join(profile.rootDir, "fake-mpv-evidence.jsonl");
      env.KUNAI_FAKE_MPV_MODE = options.fakeMpvMode ?? "normal";
    }
    cleanups.push(applyEnv(env));

    container = await bootContainer(options, profile, {
      blockedHosts,
      nativeFetch,
      runBeforeMount: true,
    });
    const { AppRoot } = await import("@/app-shell/ink-shell");
    handle = render(createElement(AppRoot, { container }), { columns, rows });
  } catch (error) {
    try {
      handle?.unmount();
    } catch {
      // best effort
    }
    forceSettleAllRootContent("agent-session-boot-failed");
    await disposeContainer(container);
    runCleanups();
    activeSession = null;
    if (profile) disposeIsolatedCliProfile(profile);
    throw error;
  }

  // Boot succeeded. `handle` and `sessionContainer` are replaced on relaunch:
  // the next session is a new container, not the one beginShutdown() already ran.
  if (!handle || !container || !profile) {
    throw new Error("unreachable: boot finished without handle/container/profile");
  }
  const sessionProfile = profile;
  let sessionContainer: Container | null = container;
  const requireHandle = (): RenderHandle => {
    if (!handle) throw new Error("session is not mounted (disposed?)");
    return handle;
  };

  const frame = (): string => stripAnsi(requireHandle().lastFrame()).replace(/\s+$/, "");

  // --- Real session loop ----------------------------------------------------
  // The phase machine (Search → Playback → repeat) drives mountRootContent the
  // same way main.ts's SessionController.run does. Without it, AppRoot only
  // ever shows the idle welcome.
  const { SessionController } = await import("@/app/session/SessionController");
  let controller: SessionController = new SessionController(container);
  let runPromise: Promise<void> | null = null;
  let quitIntent: ShutdownIntent | null = null;
  let controllerGeneration = 0;

  let loopError: Error | null = null;
  const throwIfLoopFailed = () => {
    if (loopError) throw loopError;
  };

  const startLoop = (bootstrap: SessionBootstrap = {}) => {
    runPromise = controller.run(bootstrap).catch((error) => {
      // A failed loop is a finding, not a crash — surface it on the next wait.
      loopError = error instanceof Error ? error : new Error(String(error));
    });
  };

  // The shell's quit paths (Ctrl+C, /quit) request shutdown through this
  // bridge. Unbound, requestAppShutdown would SIGINT this test process — so
  // binding is not optional. The intent drives the real quiescence path.
  unbindShutdown = bindShutdownRequestHandler((intent) => {
    quitIntent = intent;
    controller.beginShutdown();
  });
  startLoop(options.bootstrap ?? {});

  const stopLoop = async () => {
    if (!runPromise) return;
    // Take the REAL quit path first — what a user does: Esc closes any open
    // overlay (settings/pickers hold the browse mount pending underneath —
    // verified: Esc-then-dispose unwinds in ~10ms), `q` is the cancel binding
    // on playback/failover surfaces where Esc can drop into a remount gap
    // (verified: fail-pre-loaded teardown wedged past the 10s budget without
    // it), then Ctrl+C reaches the shell's own handler → requestAppShutdown →
    // our bound handler → beginShutdown. forceSettle alone cannot unwind an
    // overlay-blocked mount.
    for (const key of [K.esc, K.esc, "q", K.ctrlC]) {
      try {
        handle?.stdin.enqueue(key);
      } catch {
        // stdin already torn down — fall through to the settle loop
      }
      await Bun.sleep(60);
    }
    controller.beginShutdown();
    // Phases mount NEW root content while unwinding (killing mpv resolves the
    // player promise, which mounts post-play, which blocks on input nobody
    // sends) — keep settling mounts until run() actually returns, bounded.
    // And resend Esc on a slow cadence: a quit key can land in a surface's
    // input-attach gap (overlay mounted, handlers attach a tick later) and be
    // dropped, leaving the picker wait parked. A user just presses it again.
    // Esc is the safe retry — it cancels overlays without typing into inputs.
    const deadline = Date.now() + SESSION_STOP_TIMEOUT_MS;
    let nextEscAt = 0;
    while (Date.now() < deadline) {
      if (Date.now() >= nextEscAt) {
        try {
          handle?.stdin.enqueue(K.esc);
        } catch {
          // stdin already torn down — keep settling
        }
        nextEscAt = Date.now() + 800;
      }
      forceSettleAllRootContent("agent-session-stop");
      const done = await Promise.race([
        runPromise.then(
          () => true,
          () => true, // a failed loop still counts as stopped
        ),
        Bun.sleep(25).then(() => false),
      ]);
      if (done) return;
    }
    // Degrade, don't wedge: the real shutdown coordinator force-exits after its
    // budget without awaiting run(), so a phase parked on a wait that ignores
    // the abort (observed: mid-bootstrap under fail-pre-loaded) must not hang
    // the harness. Record it as a finding in the journal — the abandoned
    // promise is harmless in a process that is ending anyway.
    pushJournal(
      "forced-stop",
      `session loop still parked after ${SESSION_STOP_TIMEOUT_MS}ms — a phase awaited through abort`,
      frame(),
    );
    console.error(
      `[agent] forced stop: session loop still parked after ${SESSION_STOP_TIMEOUT_MS}ms — a phase awaited through abort`,
    );
  };

  // Relaunch and dispose share one queue so a second relaunch waits for the
  // first, and dispose never retires a container the in-flight relaunch is
  // still retiring. `relaunchInFlight` collapses overlapping relaunch calls
  // onto that one piece of work instead of queueing a second dispose.
  let lifecycle: Promise<void> = Promise.resolve();
  let relaunchInFlight: Promise<void> | null = null;
  const disposalCountByContainer = new Map<Container, number>();

  const enqueue = (work: () => Promise<void>): Promise<void> => {
    const run = lifecycle.then(work, work);
    lifecycle = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const retireContainer = async (target: Container | null): Promise<void> => {
    if (!target) return;
    disposalCountByContainer.set(target, (disposalCountByContainer.get(target) ?? 0) + 1);
    await disposeContainer(target);
  };

  const performRelaunch = async (): Promise<void> => {
    // stopLoop sends the real Ctrl+C — only after it returns is quitIntent
    // populated, so the journal records the actual reason, not a guess.
    await stopLoop();
    pushJournal("quit", `quit (${quitIntent?.reason ?? "driver"})`, frame());
    const generation = ++controllerGeneration;
    try {
      handle?.unmount();
    } catch {
      // The next mount must not see a live Ink root.
    }
    handle = null;
    forceSettleAllRootContent("agent-session-relaunch");
    quitIntent = null;
    loopError = null;
    const retiringController = controller;
    const retiringContainer = sessionContainer;
    sessionContainer = null;
    // Same order as a process exit: the player stops, its IPC socket closes,
    // then the container releases databases and timers.
    retiringController.beginShutdown();
    await retiringController.releaseExternalResources();
    await retireContainer(retiringContainer);
    if (generation !== controllerGeneration || disposed) return;
    const next = await bootContainer(options, sessionProfile, {
      blockedHosts,
      nativeFetch,
      runBeforeMount: false,
    });
    if (generation !== controllerGeneration || disposed) {
      next.player.beginShutdown();
      await next.player.releasePersistentSession();
      await retireContainer(next);
      return;
    }
    sessionContainer = next;
    controller = new SessionController(next);
    const { AppRoot } = await import("@/app-shell/ink-shell");
    handle = render(createElement(AppRoot, { container: next }), { columns, rows });
    if (generation !== controllerGeneration || disposed) return;
    startLoop();
    pushJournal("relaunch", "relaunch", frame());
  };

  const session: AgentSession = {
    profile: sessionProfile,
    journal,
    press(...keys) {
      throwIfLoopFailed();
      for (const key of keys) {
        requireHandle().stdin.enqueue(key);
      }
      pushJournal("press", keys.map(keyLabel).join(" "), frame());
    },
    async waitForFrame(pred, label, timeoutMs) {
      await withTimeoutContext(() =>
        waitUntil(
          () => {
            throwIfLoopFailed();
            return pred(frame());
          },
          {
            label: label ?? "waitForFrame",
            timeoutMs: timeoutMs ?? SETTLE_TIMEOUT_MS,
            tick: pollSleep,
          },
        ),
      );
      pushJournal("wait", label ?? "waitForFrame", frame());
    },
    async waitSettled() {
      let last = frame();
      let stable = 0;
      await waitUntil(
        () => {
          throwIfLoopFailed();
          return stable >= SETTLE_POLLS;
        },
        {
          label: "waitSettled",
          timeoutMs: SETTLE_TIMEOUT_MS,
          tick: async (ms) => {
            await pollSleep(ms);
            const next = frame();
            stable = next === last ? stable + 1 : 0;
            last = next;
          },
        },
      );
      pushJournal("wait", "waitSettled", frame());
    },
    frame,
    frames: () => requireHandle().frames,
    inspect: () => createProfileInspector(sessionProfile.paths),
    async waitForBackend(pred, label, timeoutMs) {
      await withTimeoutContext(() =>
        waitUntil(
          () => {
            throwIfLoopFailed();
            return pred(createProfileInspector(sessionProfile.paths));
          },
          {
            label: label ?? "waitForBackend",
            timeoutMs: timeoutMs ?? SETTLE_TIMEOUT_MS,
            tick: pollSleep,
          },
        ),
      );
    },
    snapshot: takeSnapshot,
    diffSince: (before) => diffSnapshots(before, takeSnapshot()),
    note(text) {
      pushJournal("note", text, frame());
    },
    quitRequested: () => quitIntent,
    relaunch() {
      if (disposed) return Promise.resolve();
      if (relaunchInFlight) return relaunchInFlight;
      const run = enqueue(async () => {
        if (disposed) return;
        await performRelaunch();
      });
      relaunchInFlight = run;
      return run.finally(() => {
        if (relaunchInFlight === run) relaunchInFlight = null;
      });
    },
    containerDisposalCounts() {
      return [...disposalCountByContainer.values()];
    },
    assertPrivacyClean() {
      const config = session.inspect().config();
      const installId = typeof config.installId === "string" ? config.installId.trim() : "";
      if (installId.length > 0) {
        throw new Error(
          `privacy invariant: an installId was present during the session. ` +
            `Hazard 3: only an explicit keystroke may enable analytics.`,
        );
      }
      if (config.analytics === "enabled") {
        throw new Error("privacy invariant: analytics ended the session enabled");
      }
    },
    blockedHosts() {
      return [...blockedHosts];
    },
    sessionState() {
      if (!sessionContainer) throw new Error("sessionState: the session has no container");
      return sessionContainer.stateManager.getState();
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      await enqueue(async () => {
        controllerGeneration += 1;
        try {
          await stopLoop();
        } finally {
          try {
            handle?.unmount();
          } catch {
            // Ink may already be unmounted by an in-flight relaunch.
          } finally {
            handle = null;
            // Module-level shell globals must be cleared before the next session —
            // synchronously, or a following createAgentSession can inherit the
            // previous session's content mount or leak a blocked mount promise.
            forceSettleAllRootContent("agent-session-dispose");
            const retiring = sessionContainer;
            sessionContainer = null;
            controller.beginShutdown();
            await controller.releaseExternalResources();
            await retireContainer(retiring);
            unbindShutdown?.();
            runCleanups();
            disposeIsolatedCliProfile(sessionProfile);
            activeSession = null;
          }
        }
      });
    },
  };
  return session;
}
