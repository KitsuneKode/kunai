import { dbg } from "@/logger";

import type { MpvIpcSession, MpvIpcSessionOptions } from "./mpv-ipc";
import type { ActivePlayerControl } from "./PlayerControlService";

/** mpv drops the link just before it exits, so its exit gets to speak first. */
const RETRY_MS = 1_000;

type MpvControlLinkDeps = {
  readonly open: (options: MpvIpcSessionOptions) => Promise<MpvIpcSession>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly options: () => Omit<MpvIpcSessionOptions, "onClose">;
  readonly current: () => MpvIpcSession | null;
  readonly install: (session: MpvIpcSession | null) => void;
  /** The playback running now, or null once mpv is gone or on its way out. */
  readonly playing: () => object | null;
  /** mpv is alive, nobody can reach it, and one more try did not help. */
  readonly onLost: () => void;
};

/** The link Kunai steers mpv through, opened once more when it drops. */
export class MpvControlLink {
  private readonly closed = new WeakSet<MpvIpcSession>();

  constructor(private readonly deps: MpvControlLinkDeps) {}

  isClosed(session: MpvIpcSession): boolean {
    return this.closed.has(session);
  }

  async open(): Promise<MpvIpcSession> {
    let opened: MpvIpcSession | undefined;
    let closed = false;
    opened = await this.deps.open({
      ...this.deps.options(),
      onClose: () => {
        closed = true;
        if (!opened) return;
        this.closed.add(opened);
        if (this.deps.current() !== opened) return;
        this.deps.install(null);
        void this.restore();
      },
    });
    if (closed) this.closed.add(opened);
    return opened;
  }

  /** Recover an end-file missed before IPC connected, without blocking a healthy start. */
  async recoverOpenError(session: MpvIpcSession, onError: (error: string) => void): Promise<void> {
    const reply = await session
      .send(["get_property", "user-data/kunai-open-error"], 1000)
      .catch(() => null);
    if (reply?.ok && typeof reply.response.data === "string" && reply.response.data)
      onError(reply.response.data);
  }

  /** From here on the session is the link, and keys pressed in mpv's window reach the app. */
  use(session: MpvIpcSession): void {
    this.deps.install(session);
    // The Lua script writes these user-data properties for key presses.
    void session.send(["observe_property", 200, "user-data/kunai-request"], 1_000);
    void session.send(["observe_property", 201, "user-data/kunai-resume-choice"], 1_000);
    void session.send(["observe_property", 202, "user-data/kunai-track-changed"], 1_000);
  }

  /**
   * mpv closes the link when it quits, and its exit settles the playback. When
   * the link drops and mpv stays, nothing would: no progress, no end of file and
   * no stall would ever arrive. Open it once more, and if mpv does not answer,
   * hand the stream on as dead so playback continues from where it was.
   */
  private async restore(): Promise<void> {
    const playing = this.deps.playing();
    const lost = () =>
      playing !== null && this.deps.playing() === playing && this.deps.current() === null;
    await this.deps.sleep(RETRY_MS);
    if (!lost()) return;
    try {
      const session = await this.open();
      if (lost() && !this.isClosed(session)) {
        this.use(session);
        dbg("mpv-ipc", "control-link-restored", {});
        return;
      }
      await session.close().catch(() => {});
    } catch (error) {
      dbg("mpv-ipc", "control-link-lost", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    if (lost()) this.deps.onLost();
  }
}

type EpisodeNavigation = Parameters<
  NonNullable<ActivePlayerControl["setEpisodeNavigationAvailability"]>
>[0];

/** Tells the Lua script which of its next and previous buttons work, and why not. */
export async function sendEpisodeNavigation(
  session: MpvIpcSession,
  state: EpisodeNavigation,
): Promise<void> {
  const properties = {
    "can-next": state.hasNext,
    "can-previous": state.hasPrevious,
    "next-label": state.nextLabel ?? "",
    "previous-label": state.previousLabel ?? "",
    "next-unavailable": state.nextUnavailableReason ?? "",
    "previous-unavailable": state.previousUnavailableReason ?? "",
  };
  await Promise.all(
    Object.entries(properties).map(([name, value]) =>
      session.send(["set_property", `user-data/kunai-${name}`, value], 1_000),
    ),
  );
}
