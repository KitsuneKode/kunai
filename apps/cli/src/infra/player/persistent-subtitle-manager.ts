import type { SubtitleTrack } from "@/domain/types";
import { isJsonNumber, isJsonObject } from "@kunai/types";

import type { MpvIpcSession } from "./mpv-ipc";
import { isLocalSubtitlePath, type MpvUrlKind } from "./mpv-playback-url";
import {
  collectAdditionalSubtitleTracks,
  describeSubtitleTrackForMpv,
} from "./mpv-subtitle-tracks";
import type { PlayerCycleOptions } from "./persistent-player-cycle";
import { extractExternalSubtitleIds } from "./subtitle-track-cache";

const MPV_SUBTITLE_ATTACH_TIMEOUT_MS = 8_000;

export type PersistentLateSubtitleAttachment = {
  primarySubtitle?: string | null;
  subtitleTracks?: readonly SubtitleTrack[];
};

export type SubtitleAttachmentResult =
  | { readonly status: "attached"; readonly attachedCount: number }
  | { readonly status: "none-requested"; readonly attachedCount: 0 }
  | { readonly status: "no-ipc"; readonly attachedCount: 0 }
  | {
      readonly status: "sub-add-failed";
      readonly attachedCount: number;
      readonly failedTrack: "primary" | "additional";
    };

export class PersistentSubtitleManager {
  constructor(
    private readonly isSelectionEnabled: () => boolean = () => true,
    private readonly resolveSubtitle?: (url: string, kind: MpvUrlKind) => Promise<string | null>,
  ) {}

  private async resolveForMpv(
    url: string,
    kind: MpvUrlKind,
    isCurrent: () => boolean,
  ): Promise<string | null> {
    const path = this.resolveSubtitle
      ? await this.resolveSubtitle(url, kind)
      : kind === "local"
        ? url
        : null;
    return path && isCurrent() && isLocalSubtitlePath(path) ? path : null;
  }

  private observedSubtitleId: number | undefined;
  private explicitlyOff = false;

  private readonly addedTracks = new Map<string, SubtitleTrack>();
  private addedPrimary?: string;

  beginFile(): void {
    this.resetSelectionObservation();
    this.addedTracks.clear();
    this.addedPrimary = undefined;
  }

  /** File-local ids vanish on reload. Keep the chosen URL and any explicit Off. */
  prepareForReload(
    options: PlayerCycleOptions,
    existingPath: (url: string) => string | undefined,
  ): PlayerCycleOptions {
    const tracks = new Map(options.subtitleTracks?.map((track) => [track.url, track]));
    for (const [url, track] of this.addedTracks) tracks.set(url, track);
    const selected = this.observedSubtitleId;
    this.observedSubtitleId = undefined;
    const picked =
      selected &&
      [...tracks.keys()].find((url) => {
        const path = existingPath(url);
        return path && this.findExternalSubtitleId(path) === selected;
      });
    const primary = picked || this.addedPrimary || options.primarySubtitle;
    return {
      ...options,
      primarySubtitle: primary,
      subtitleUrlKind: primary === options.primarySubtitle ? options.subtitleUrlKind : "remote",
      subtitleTracks: [...tracks.values()],
    };
  }

  noteSelectedSubtitle(id: number, explicit = false): void {
    if (id === 0 && (explicit || (this.observedSubtitleId ?? 0) > 0)) this.explicitlyOff = true;
    if (id > 0) this.explicitlyOff = false;
    this.observedSubtitleId = id;
  }
  resetSelectionObservation(): void {
    this.observedSubtitleId = undefined;
    this.explicitlyOff = false;
  }
  private selectionEnabled(): boolean {
    return this.observedSubtitleId !== undefined && this.observedSubtitleId > 0
      ? true
      : !this.explicitlyOff && this.isSelectionEnabled();
  }

  shouldSelectLatePrimary(): boolean {
    return this.selectionEnabled() && !(this.observedSubtitleId && this.observedSubtitleId > 0);
  }

  private async preserveOff(ipc: MpvIpcSession, isCurrent: () => boolean): Promise<void> {
    if (isCurrent() && !this.selectionEnabled()) {
      await ipc.send(["set_property", "sid", "no"], 1_000);
    }
  }

  private lastTrackList: unknown = null;
  private externalSubtitleIds: number[] = [];
  /** Tracks mpv did not answer for once. They get one more try, not one per episode. */
  private readonly unansweredRemovals = new Set<number>();

  updateTrackList(trackList: unknown): void {
    this.lastTrackList = trackList;
    this.externalSubtitleIds = extractExternalSubtitleIds(trackList);
  }

  currentTrackList(): unknown {
    return this.lastTrackList;
  }

  findExternalSubtitleId(url: string): number | undefined {
    if (!isLocalSubtitlePath(url) || !Array.isArray(this.lastTrackList)) return undefined;
    const track = this.lastTrackList.find(
      (value) =>
        isJsonObject(value) &&
        value.type === "sub" &&
        value.external === true &&
        value["external-filename"] === url &&
        isJsonNumber(value.id) &&
        Number.isSafeInteger(value.id) &&
        value.id > 0,
    );
    return isJsonObject(track) && isJsonNumber(track.id) ? track.id : undefined;
  }

  cachedExternalSubtitleIds(): number[] {
    return [...this.externalSubtitleIds];
  }

  async removeExternalSubtitles(
    ipcSession: MpvIpcSession | null,
    isCurrent: () => boolean = () => true,
  ): Promise<boolean> {
    if (!ipcSession || !isCurrent()) return false;
    if (this.externalSubtitleIds.length === 0) return true;

    // Every change below makes a new array, so this walks the one it started with.
    for (const trackId of this.externalSubtitleIds) {
      if (!isCurrent()) return false;
      const result = await ipcSession.send(["sub-remove", trackId], 1_000);
      if (!result.ok && result.sessionEnded) return false;
      const unanswered = !result.ok && result.error === "timeout";
      if (unanswered && !this.unansweredRemovals.has(trackId)) {
        this.unansweredRemovals.add(trackId);
        continue;
      }
      // Removed, or refused because it was already gone. mpv may have sent a
      // newer track list meanwhile, so only this one leaves the list.
      this.unansweredRemovals.delete(trackId);
      this.externalSubtitleIds = this.externalSubtitleIds.filter((id) => id !== trackId);
    }
    return isCurrent();
  }

  async replaceSubtitleInventory(
    ipcSession: MpvIpcSession | null,
    primarySubtitle: string | null,
    subtitleTracks?: readonly SubtitleTrack[],
    onAttached?: (trackCount: number) => void,
    primarySubtitleKind: MpvUrlKind = "remote",
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    if (!ipcSession || !isCurrent()) return;

    if (!(await this.removeExternalSubtitles(ipcSession, isCurrent))) return;

    // Dedup and metadata always work on the ORIGINAL URLs; only the string
    // written into the IPC command is the resolved local path.
    const safePrimary = primarySubtitle
      ? await this.resolveForMpv(primarySubtitle, primarySubtitleKind, isCurrent)
      : null;
    if (!isCurrent()) return;
    if (safePrimary) {
      const primary = describeSubtitleTrackForMpv(primarySubtitle ?? "", subtitleTracks);
      const result = await ipcSession.send(
        [
          "sub-add",
          safePrimary,
          // The download took a while; a track picked meanwhile stays picked.
          this.shouldSelectLatePrimary() ? "select" : "auto",
          primary.title,
          primary.language,
        ],
        MPV_SUBTITLE_ATTACH_TIMEOUT_MS,
      );
      if (!result.ok || !isCurrent()) return;
    }

    const additionalTracks = collectAdditionalSubtitleTracks(primarySubtitle, subtitleTracks);
    let attachedAdditional = 0;
    for (const track of additionalTracks) {
      if (!isCurrent()) return;
      const resolved = await this.resolveForMpv(track.url, "remote", isCurrent);
      if (!isCurrent()) return;
      if (!resolved) continue;
      const result = await ipcSession.send(
        ["sub-add", resolved, "auto", track.display ?? "", track.language ?? ""],
        MPV_SUBTITLE_ATTACH_TIMEOUT_MS,
      );
      if (!result.ok || !isCurrent()) return;
      attachedAdditional += 1;
    }

    await this.preserveOff(ipcSession, isCurrent);
    const attachedCount = (safePrimary ? 1 : 0) + attachedAdditional;
    if (attachedCount > 0 && isCurrent()) {
      onAttached?.(attachedCount);
    }
  }

  async attachSubtitles(
    ipcSession: MpvIpcSession | null,
    attachment: PersistentLateSubtitleAttachment,
    isCurrent: () => boolean = () => true,
    selectLatePrimary?: boolean,
  ): Promise<SubtitleAttachmentResult> {
    if (!ipcSession || !isCurrent()) return { status: "no-ipc", attachedCount: 0 };
    let attached = 0;
    const safePrimary = attachment.primarySubtitle
      ? await this.resolveForMpv(attachment.primarySubtitle, "remote", isCurrent)
      : null;
    if (!isCurrent()) return { status: "none-requested", attachedCount: 0 };
    // Manual picks omit this flag. A background download must still yield to a newer pick.
    const selectPrimary =
      selectLatePrimary === undefined || (selectLatePrimary && this.shouldSelectLatePrimary());
    const additionalTracks = collectAdditionalSubtitleTracks(
      attachment.primarySubtitle ?? null,
      attachment.subtitleTracks,
    );
    if (!safePrimary && additionalTracks.length === 0) {
      return { status: "none-requested", attachedCount: 0 };
    }

    if (safePrimary) {
      const primary = describeSubtitleTrackForMpv(
        attachment.primarySubtitle ?? "",
        attachment.subtitleTracks,
      );
      const select = selectPrimary && this.selectionEnabled();
      const result = await ipcSession.send(
        ["sub-add", safePrimary, select ? "select" : "auto", primary.title, primary.language],
        MPV_SUBTITLE_ATTACH_TIMEOUT_MS,
      );
      if (!isCurrent()) return { status: "none-requested", attachedCount: 0 };
      await this.preserveOff(ipcSession, isCurrent);
      if (!result.ok)
        return { status: "sub-add-failed", attachedCount: attached, failedTrack: "primary" };
      const url = attachment.primarySubtitle;
      if (url && isCurrent()) {
        this.addedTracks.set(
          url,
          attachment.subtitleTracks?.find((track) => track.url === url) ?? { url },
        );
        if (select) this.addedPrimary = url;
      }
      attached += 1;
    }

    for (const track of additionalTracks) {
      if (!isCurrent()) return { status: "none-requested", attachedCount: 0 };
      const resolved = await this.resolveForMpv(track.url, "remote", isCurrent);
      if (!isCurrent()) return { status: "none-requested", attachedCount: 0 };
      if (!resolved) continue;
      const result = await ipcSession.send(
        ["sub-add", resolved, "auto", track.display ?? "", track.language ?? ""],
        MPV_SUBTITLE_ATTACH_TIMEOUT_MS,
      );
      if (!isCurrent()) return { status: "none-requested", attachedCount: 0 };
      await this.preserveOff(ipcSession, isCurrent);
      if (result.ok) {
        if (isCurrent()) this.addedTracks.set(track.url, track);
        attached += 1;
      } else
        return { status: "sub-add-failed", attachedCount: attached, failedTrack: "additional" };
    }

    return attached > 0
      ? { status: "attached", attachedCount: attached }
      : { status: "none-requested", attachedCount: 0 };
  }
}
