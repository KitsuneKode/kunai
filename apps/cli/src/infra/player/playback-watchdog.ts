import type { PlayerStatsSample } from "./mpv-stats";
import {
  hasDecodedVideo,
  readSelectedVideoTrack,
  VIDEO_DECODE_GRACE_SECONDS,
} from "./playback-output-gate";
import type { PlayerPlaybackEvent } from "./PlayerService";

export interface PlaybackWatchdog {
  observe(sample: PlayerStatsSample): void;
  stop(): void;
  /** A new file owns fresh samples and progress clocks. */
  reset(): void;
}

/** A timer this late was not slow, it was asleep with the computer. */
const SLEEP_GAP_MS = 10_000;
/** mpv sends many samples a second while it buffers; once a second is enough to show. */
const BUFFERING_EVENT_EVERY_MS = 1_000;

function isPlaybackInactive(sample: PlayerStatsSample): boolean {
  // core-idle also means cache starvation or restart, not a user pause.
  // Explicit pause and no loaded file are the states that stop stall clocks.
  return Boolean(sample.paused || sample.idleActive);
}

export function createPlaybackWatchdog(
  emit: (event: PlayerPlaybackEvent) => void,
  options?: {
    intervalMs?: number;
    stallAfterMs?: number;
    seekStallAfterMs?: number;
    cacheStallAfterMs?: number;
    networkReadDeadAfterMs?: number;
    networkSampleEveryMs?: number;
    slowNetworkAfterMs?: number;
    /** Media-clock seconds without a frame, after frames had started, before `video-lost`. */
    videoLostAfterSeconds?: number;
    /**
     * Total wall-clock ms the media position may stay frozen (not paused, not
     * seeking) before the stall escalates to a `progress` kind — the action
     * tier that reconnect/failover consumes. Byte-level evidence is not the
     * ground truth here: a server trickling init segments keeps cacheSpeed
     * positive forever while the user watches a frozen frame, so only the
     * media clock decides.
     */
    progressEscalateAfterMs?: number;
  },
): PlaybackWatchdog {
  const intervalMs = options?.intervalMs ?? 2_500;
  const stallAfterMs = options?.stallAfterMs ?? 12_000;
  const seekStallAfterMs = options?.seekStallAfterMs ?? 8_000;
  const cacheStallAfterMs = options?.cacheStallAfterMs ?? 20_000;
  /** Demuxer reports underrun + zero read rate while waiting for cache (see mpv demuxer-cache-state). */
  const networkReadDeadAfterMs = options?.networkReadDeadAfterMs ?? 8_000;
  const networkSampleEveryMs = options?.networkSampleEveryMs ?? 2_500;
  const slowNetworkAfterMs = options?.slowNetworkAfterMs ?? 6_000;
  const videoLostAfterSeconds = options?.videoLostAfterSeconds ?? VIDEO_DECODE_GRACE_SECONDS;
  const progressEscalateAfterMs = options?.progressEscalateAfterMs ?? 30_000;
  let latest: PlayerStatsSample | null = null;
  let hasProgress = false;
  let lastPosition = 0;
  let lastProgressAt = Date.now();
  let lastCacheAheadSeconds = 0;
  let lastCacheProgressAt = Date.now();
  let seekingSince: number | null = null;
  let emittedStreamStall = false;
  let emittedSeekStall = false;
  let pausedOrIdle = false;
  let networkReadDeadSince: number | null = null;
  let emittedNetworkReadDead = false;
  let bufferingSince: number | null = null;
  let lastBufferingEventAt: number | null = null;
  let emittedSlowNetwork = false;
  let lastNetworkSampleAt = 0;
  // Frames that stop while the clock keeps running (audio plays on, picture
  // frozen or gone), measured in media-clock seconds since the last frame.
  let hadDecodedVideo = false;
  let videoLostAtPosition: number | null = null;
  let emittedVideoLost = false;
  let emittedProgressEscalation = false;
  let lastTickAt = Date.now();

  const observeVideoOutput = (sample: PlayerStatsSample) => {
    if (hasDecodedVideo(sample)) {
      hadDecodedVideo = true;
      videoLostAtPosition = null;
      emittedVideoLost = false;
      return;
    }
    // Turning video off (vid=no) is a choice, and a seek or pause stops the clock.
    const videoSelected = readSelectedVideoTrack(sample.trackList)?.selected === true;
    if (!hadDecodedVideo || !videoSelected || sample.seeking || isPlaybackInactive(sample)) {
      videoLostAtPosition = null;
      return;
    }
    videoLostAtPosition ??= sample.positionSeconds;
    const secondsWithoutVideo = sample.positionSeconds - videoLostAtPosition;
    if (secondsWithoutVideo >= videoLostAfterSeconds && !emittedVideoLost) {
      emittedVideoLost = true;
      emit({
        type: "stream-stalled",
        secondsWithoutProgress: Math.round(secondsWithoutVideo),
        stallKind: "video-lost",
        duringStartup: false,
      });
    }
  };

  const resetProgressClock = (observedAt: number, positionSeconds: number) => {
    lastPosition = positionSeconds;
    lastProgressAt = observedAt;
    lastCacheProgressAt = observedAt;
    emittedStreamStall = false;
    emittedProgressEscalation = false;
  };

  /** Start every stall clock again from now, keeping what has already played. */
  const forgiveElapsed = (now: number, positionSeconds: number) => {
    resetProgressClock(now, positionSeconds);
    seekingSince = null;
    emittedSeekStall = false;
    networkReadDeadSince = null;
    emittedNetworkReadDead = false;
    bufferingSince = null;
    emittedSlowNetwork = false;
  };

  const timer = setInterval(() => {
    const now = Date.now();
    const sinceLastTick = now - lastTickAt;
    lastTickAt = now;
    const sample = latest;
    if (!sample) return;

    // The timer itself did not run: the computer slept. The clock moved on but
    // the player never had that time to make progress, so it gets a fresh start.
    if (sinceLastTick > intervalMs + SLEEP_GAP_MS) {
      forgiveElapsed(now, sample.positionSeconds);
      return;
    }

    const userPausedOrIdle = isPlaybackInactive(sample);

    if (userPausedOrIdle) {
      pausedOrIdle = true;
      forgiveElapsed(now, sample.positionSeconds);
      return;
    }

    if (pausedOrIdle) {
      pausedOrIdle = false;
      forgiveElapsed(now, sample.positionSeconds);
    }

    if (sample.seeking) {
      seekingSince ??= now;
      const seekingForMs = now - seekingSince;
      if (seekingForMs >= seekStallAfterMs && !emittedSeekStall) {
        emittedSeekStall = true;
        emit({ type: "seek-stalled", secondsSeeking: Math.round(seekingForMs / 1000) });
      }
      // A seek that never lands is a dead stream like any other.
      if (seekingForMs >= progressEscalateAfterMs && !emittedProgressEscalation) {
        emittedProgressEscalation = true;
        emit({
          type: "stream-stalled",
          secondsWithoutProgress: Math.round(seekingForMs / 1000),
          stallKind: "progress",
          duringStartup: !hasProgress,
        });
      }
      return;
    }

    seekingSince = null;
    emittedSeekStall = false;

    // Ground-truth backstop, checked before either stall path: whatever the
    // bytes are doing — and a trickling server can keep cacheSpeed positive
    // forever — a media clock frozen this long means the user is watching a
    // frozen frame. Escalate exactly once per freeze; recovery or a reload
    // resets the latch through the progress clock.
    const positionFrozenForMs = now - lastProgressAt;
    if (positionFrozenForMs >= progressEscalateAfterMs && !emittedProgressEscalation) {
      emittedProgressEscalation = true;
      emit({
        type: "stream-stalled",
        secondsWithoutProgress: Math.round(positionFrozenForMs / 1000),
        stallKind: "progress",
        duringStartup: !hasProgress,
      });
      // The listener may have switched source, which resets this watchdog.
      if (latest !== sample) return;
    }

    if (sample.pausedForCache) {
      bufferingSince ??= now;
      const bufferingForMs = now - bufferingSince;
      const rawRate = sample.demuxerRawInputRate;
      const networkReadDead =
        sample.demuxerViaNetwork === true && sample.demuxerCacheUnderrun === true && rawRate === 0;

      if (networkReadDead) {
        networkReadDeadSince ??= now;
        const deadForMs = now - networkReadDeadSince;
        if (deadForMs >= networkReadDeadAfterMs && !emittedNetworkReadDead) {
          emittedNetworkReadDead = true;
          emittedStreamStall = true;
          emit({
            type: "stream-stalled",
            secondsWithoutProgress: Math.round(deadForMs / 1000),
            stallKind: "network-read-dead",
            duringStartup: !hasProgress,
          });
          if (latest !== sample) return;
        }
      } else {
        networkReadDeadSince = null;
        emittedNetworkReadDead = false;
      }

      const cacheAhead = sample.demuxerCacheDurationSeconds ?? 0;
      const cacheSpeed = sample.cacheSpeedBytesPerSecond ?? 0;
      if (cacheAhead > lastCacheAheadSeconds + 0.25 || cacheSpeed > 0) {
        lastCacheProgressAt = now;
        emittedStreamStall = false;
      }
      lastCacheAheadSeconds = cacheAhead;

      if (bufferingForMs >= slowNetworkAfterMs && !emittedSlowNetwork && !emittedNetworkReadDead) {
        emittedSlowNetwork = true;
        emit({
          type: "stream-slow",
          state: "slow-network-suspected",
          secondsBuffering: Math.round(bufferingForMs / 1000),
          cacheAheadSeconds: sample.demuxerCacheDurationSeconds,
          cacheSpeed: sample.cacheSpeedBytesPerSecond,
        });
      }

      const cacheStalledForMs = now - lastCacheProgressAt;
      if (cacheStalledForMs >= cacheStallAfterMs && !emittedStreamStall) {
        emittedStreamStall = true;
        emit({
          type: "stream-stalled",
          secondsWithoutProgress: Math.round(cacheStalledForMs / 1000),
          duringStartup: !hasProgress,
        });
      }
      return;
    }

    networkReadDeadSince = null;
    emittedNetworkReadDead = false;
    bufferingSince = null;
    emittedSlowNetwork = false;

    const stalledForMs = now - lastProgressAt;
    if (stalledForMs >= stallAfterMs && !emittedStreamStall) {
      emittedStreamStall = true;
      emit({
        type: "stream-stalled",
        secondsWithoutProgress: Math.round(stalledForMs / 1000),
        duringStartup: !hasProgress,
      });
    }
  }, intervalMs);

  return {
    observe(sample) {
      const firstSample = latest === null;
      const wasSeeking = Boolean(latest?.seeking);
      if (firstSample) resetProgressClock(sample.observedAt, sample.positionSeconds);
      latest = sample;
      observeVideoOutput(sample);
      if (!wasSeeking && sample.seeking) {
        emittedStreamStall = false;
      }
      // A seek lands somewhere new: progress is measured from there. Keeping the
      // pre-seek position made a backward seek look stalled until playback
      // passed the old position again.
      if (wasSeeking && !sample.seeking)
        resetProgressClock(sample.observedAt, sample.positionSeconds);
      if (
        sample.demuxerViaNetwork === true &&
        sample.observedAt - lastNetworkSampleAt >= networkSampleEveryMs
      ) {
        lastNetworkSampleAt = sample.observedAt;
        emit({
          type: "network-sample",
          cacheAheadSeconds: sample.demuxerCacheDurationSeconds,
          cacheSpeed: sample.cacheSpeedBytesPerSecond,
          rawInputRate: sample.demuxerRawInputRate,
          demuxerViaNetwork: sample.demuxerViaNetwork,
          pausedForCache: sample.pausedForCache,
          underrun: sample.demuxerCacheUnderrun,
        });
      }

      if (!firstSample && sample.positionSeconds > lastPosition + 0.25) {
        hasProgress = true;
        lastPosition = sample.positionSeconds;
        lastProgressAt = sample.observedAt;
        lastCacheProgressAt = sample.observedAt;
        emittedStreamStall = false;
        emittedProgressEscalation = false;
        networkReadDeadSince = null;
        emittedNetworkReadDead = false;
        bufferingSince = null;
        emittedSlowNetwork = false;
      }

      const userPausedOrIdle = isPlaybackInactive(sample);
      if (userPausedOrIdle) {
        pausedOrIdle = true;
        resetProgressClock(sample.observedAt, sample.positionSeconds);
      }

      if (sample.pausedForCache) {
        bufferingSince ??= sample.observedAt;
        const cacheAhead = sample.demuxerCacheDurationSeconds ?? 0;
        const cacheSpeed = sample.cacheSpeedBytesPerSecond ?? 0;
        if (cacheAhead > lastCacheAheadSeconds + 0.25 || cacheSpeed > 0) {
          lastCacheProgressAt = sample.observedAt;
        }
        lastCacheAheadSeconds = cacheAhead;
        if (
          lastBufferingEventAt !== null &&
          sample.observedAt - lastBufferingEventAt < BUFFERING_EVENT_EVERY_MS
        ) {
          return;
        }
        lastBufferingEventAt = sample.observedAt;

        emit({
          type: "network-buffering",
          percent: sample.cacheBufferingState,
          cacheAheadSeconds: sample.demuxerCacheDurationSeconds,
          cacheSpeed: sample.cacheSpeedBytesPerSecond,
        });
        emit({
          type: "stream-slow",
          state: "buffering-observed",
          secondsBuffering: Math.max(0, Math.round((sample.observedAt - bufferingSince) / 1000)),
          cacheAheadSeconds: sample.demuxerCacheDurationSeconds,
          cacheSpeed: sample.cacheSpeedBytesPerSecond,
        });
      } else {
        lastBufferingEventAt = null;
      }
    },
    reset() {
      latest = null;
      hasProgress = false;
      resetProgressClock(Date.now(), 0);
      lastCacheAheadSeconds = 0;
      seekingSince = null;
      emittedSeekStall = false;
      pausedOrIdle = false;
      networkReadDeadSince = null;
      emittedNetworkReadDead = false;
      bufferingSince = null;
      emittedSlowNetwork = false;
      lastNetworkSampleAt = 0;
      lastBufferingEventAt = null;
      hadDecodedVideo = false;
      videoLostAtPosition = null;
      emittedVideoLost = false;
    },
    stop() {
      clearInterval(timer);
    },
  };
}
