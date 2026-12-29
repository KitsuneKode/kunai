/**
 * Sleep timer and "stop after this episode" state for the phone player.
 * Pure clock injection keeps it deterministic in tests.
 */

export const SLEEP_OPTIONS = /** @type {const} */ ([
  ["0", "Off"],
  ["15", "15 minutes"],
  ["30", "30 minutes"],
  ["45", "45 minutes"],
  ["60", "60 minutes"],
  ["90", "90 minutes"],
]);

/**
 * @typedef {ReturnType<typeof setTimeout> | number} TimerHandle
 *
 * @param {{
 *   onExpire: () => void,
 *   onChange?: (state: { minutes: number, endsAt: number | null, stopAfterCurrent: boolean }) => void,
 *   now?: () => number,
 *   setTimer?: (fn: () => void, ms: number) => TimerHandle,
 *   clearTimer?: (handle: TimerHandle) => void,
 * }} deps
 */
export function createSleepTimer({
  onExpire,
  onChange,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  /** @type {TimerHandle | undefined} */
  let handle;
  let minutes = 0;
  /** @type {number | null} */
  let endsAt = null;
  let stopAfterCurrent = false;

  const emit = () => onChange?.({ minutes, endsAt, stopAfterCurrent });

  function clearHandle() {
    if (handle !== undefined) clearTimer(handle);
    handle = undefined;
  }

  /** @param {number} nextMinutes */
  function setMinutes(nextMinutes) {
    clearHandle();
    const clamped = Number.isFinite(nextMinutes) && nextMinutes > 0 ? Math.round(nextMinutes) : 0;
    minutes = clamped;
    endsAt = clamped > 0 ? now() + clamped * 60_000 : null;
    if (clamped > 0) {
      handle = setTimer(() => {
        handle = undefined;
        minutes = 0;
        endsAt = null;
        emit();
        onExpire();
      }, clamped * 60_000);
    }
    emit();
  }

  /** @param {boolean} on */
  function setStopAfterCurrent(on) {
    stopAfterCurrent = Boolean(on);
    emit();
  }

  /** Returns true when autoplay should stop after the episode that just ended. */
  function consumeStopAfterCurrent() {
    if (!stopAfterCurrent) return false;
    stopAfterCurrent = false;
    emit();
    return true;
  }

  function reset() {
    clearHandle();
    minutes = 0;
    endsAt = null;
    stopAfterCurrent = false;
    emit();
  }

  function remainingMinutes() {
    if (endsAt === null) return 0;
    return Math.max(1, Math.ceil((endsAt - now()) / 60_000));
  }

  return {
    get state() {
      return { minutes, endsAt, stopAfterCurrent };
    },
    setMinutes,
    setStopAfterCurrent,
    consumeStopAfterCurrent,
    remainingMinutes,
    reset,
    /** Short human-readable label, or empty string when inactive. */
    label() {
      const parts = [];
      if (endsAt !== null) parts.push(`Sleep in ${remainingMinutes()} min`);
      if (stopAfterCurrent) parts.push("Stops after this episode");
      return parts.join(" · ");
    },
  };
}
