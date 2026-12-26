// What the player should do to stay with the room, and what the room should hear
//
// No timers and no I/O: every call says what time it is. The hard part is
// telling a person's own pause or jump from one Kunai just made for the room,
// which must never go back out as news. So each command leaves an expectation,
// and the player reaching it is not a change.

import type { PlayerMove } from "@/domain/playback/player-move";

/** The player, read at one moment. Seconds everywhere. */
export type PlayerReading = {
  readonly position: number;
  readonly paused: boolean;
  readonly at: number;
  /** Zero when the player does not know yet. */
  readonly duration: number;
  /** Seeking, or out of data: the picture stands still though nobody paused. */
  readonly loading: boolean;
};

export type Moment = { readonly position: number; readonly paused: boolean; readonly at: number };

export type RoomMoment = Moment & {
  /** Someone jumped here, so everyone does. */
  readonly seek: boolean;
  /** Caused by the person here, or they are the one furthest behind. */
  readonly mine: boolean;
};

export type SyncMove = Extract<PlayerMove, { kind: "hold" | "go" | "rate" }>;

/** The first four are Syncplay's own numbers, so mixed rooms agree. */
const JUMP = 1;
const TOO_FAR_AHEAD = 4;
const TOO_FAR_BEHIND = 5;
const SLOW_RATE = 0.95;
const SLOW_FROM = 1;
const SLOW_UNTIL = 0.1;
/** Being behind for less than this is a player that is still catching up. */
const BEHIND_FOR = 3;
/** Between two corrections nobody asked for. VLC lands beside the mark, and must not chase it. */
const CORRECTION_REST = 10;
const HOLD_PATIENCE = 4;
const GO_PATIENCE = 10;
/** A player that landed this long ago and plays is where it is going to be. */
const LANDED_AFTER = 2;
/** A pause this close to the end is the file running out. */
const LAST_SECONDS = 3;

const whereIs = (moment: Moment, now: number): number =>
  moment.paused ? moment.position : moment.position + Math.max(0, now - moment.at);

export function createRoomSync() {
  let player: PlayerReading | null = null;
  let room: Moment | null = null;
  let together = false;
  /** Joined, but not brought to the room's place yet. */
  let fresh = false;
  let holding: { readonly paused: boolean; readonly at: number } | null = null;
  let going: Moment | null = null;
  let slowed = false;
  let behindSince: number | null = null;
  let correctedAt = -CORRECTION_REST;

  const forget = () => {
    holding = null;
    going = null;
    behindSince = null;
    correctedAt = -CORRECTION_REST;
  };
  const nearEnd = (reading: PlayerReading) =>
    reading.duration > 0 && reading.duration - reading.position < LAST_SECONDS;
  const playerAt = (now: number): Moment | null => {
    if (!player) return null;
    const paused = holding?.paused ?? player.paused;
    if (going) return { position: whereIs({ ...going, paused }, now), paused, at: now };
    return {
      position: whereIs({ ...player, paused: player.paused || player.loading }, now),
      paused,
      at: now,
    };
  };
  /** Inside this copy: a jump past its end would finish it, and mark it watched. */
  const inside = (position: number) => {
    const end = player && player.duration > 0 ? player.duration - 1 : Infinity;
    return Math.max(0, Math.min(position, end));
  };
  const go = (target: number, paused: boolean, now: number): SyncMove => {
    const to = inside(target);
    going = { position: to, paused, at: now };
    behindSince = null;
    return { kind: "go", to };
  };

  return {
    /** Watching the same thing as the room from now on. Leading brings the room here. */
    follow(options: { readonly leading: boolean }): void {
      together = true;
      fresh = !options.leading;
      if (options.leading && player) room = { ...player };
    },
    /** Not with the room: another episode, or no connection. Gives back normal speed. */
    apart(): SyncMove[] {
      together = false;
      fresh = false;
      forget();
      if (!slowed) return [];
      slowed = false;
      return [{ kind: "rate", rate: 1 }];
    },
    /** Another file: nothing known about the old one counts. */
    newFile(): void {
      player = null;
      slowed = false;
      forget();
    },
    isTogether: () => together,

    /** A fresh look at the player. Says when the person here did something. */
    read(next: PlayerReading): { readonly seek: boolean } | null {
      const before = player;
      player = next;
      let landed = false;
      if (going) {
        const waited = next.at - going.at;
        const near =
          next.position > going.position - 2 && next.position < going.position + waited + 2;
        landed = (!next.loading && (near || waited > LANDED_AFTER)) || waited > GO_PATIENCE;
        if (landed) going = null;
      }
      let expected = false;
      if (holding && (next.paused === holding.paused || next.at - holding.at > HOLD_PATIENCE)) {
        expected = true;
        holding = null;
      }
      if (!together || fresh || !before || !room) return null;
      const paused =
        !holding &&
        !expected &&
        next.paused !== before.paused &&
        next.paused !== room.paused &&
        !(next.paused && nearEnd(next));
      const moved = next.position - before.position;
      const possible = before.paused ? 0 : Math.max(0, next.at - before.at);
      const seek =
        !going &&
        !landed &&
        (moved < -JUMP || moved > possible + JUMP) &&
        Math.abs(next.position - whereIs(room, next.at)) > JUMP;
      if (!paused && !seek) return null;
      room = { position: next.position, paused: paused ? next.paused : room.paused, at: next.at };
      return { seek };
    },

    /**
     * News of the room. `busy` when the person here did something at this very
     * moment, which then goes out instead of being undone.
     */
    hear(news: RoomMoment, now: number, busy = false): SyncMove[] {
      if (!busy) room = { position: news.position, paused: news.paused, at: news.at };
      else if (news.seek && !news.mine && room)
        room = { ...room, position: news.position, at: news.at };
      if (!together || !player) return [];
      const moves: SyncMove[] = [];
      const target = whereIs(news, now);
      const here = playerAt(now);
      const ahead = here ? here.position - target : 0;
      const first = fresh;
      fresh = false;
      const running = !news.paused && !player.paused && !player.loading;

      if (news.seek && !news.mine) {
        moves.push(go(target, news.paused, now));
      } else if (first) {
        if (Math.abs(ahead) > JUMP) moves.push(go(target, news.paused, now));
      } else if (!busy && !going && !news.mine && !player.loading && !nearEnd(player)) {
        const rested = now - correctedAt >= CORRECTION_REST;
        if (ahead < -TOO_FAR_BEHIND) behindSince ??= now;
        else behindSince = null;
        const pausing = news.paused && !player.paused && Math.abs(ahead) > JUMP;
        const late = behindSince !== null && now - behindSince >= BEHIND_FOR;
        if (pausing || (rested && (ahead > TOO_FAR_AHEAD || late))) {
          correctedAt = now;
          moves.push(go(target, news.paused, now));
        }
      }
      const slow =
        running && !going && !news.mine && (slowed ? ahead > SLOW_UNTIL : ahead > SLOW_FROM);
      if (slow !== slowed && (running || !slow)) {
        slowed = slow;
        moves.push({ kind: "rate", rate: slow ? SLOW_RATE : 1 });
      }
      if (!busy && !holding && player.paused !== news.paused && !nearEnd(player)) {
        holding = { paused: news.paused, at: now };
        moves.push({ kind: "hold", paused: news.paused });
      }
      return moves;
    },

    /** News while the player here is left alone. */
    note(news: Moment): void {
      room = { position: news.position, paused: news.paused, at: news.at };
    },

    /**
     * Pause or resume the room for someone who loads. The player here is left
     * alone, unless the room had paused it and now goes on.
     */
    steer(paused: boolean, now: number): SyncMove[] {
      const from = together && !fresh ? playerAt(now) : null;
      if (from) room = { position: from.position, paused, at: now };
      else if (room) room = { position: whereIs(room, now), paused, at: now };
      if (paused || !from?.paused) return [];
      holding = { paused: false, at: now };
      return [{ kind: "hold", paused: false }];
    },

    /** What the server is told: where this copy is, or is about to be. */
    report(now: number): Moment | null {
      if (together && !fresh) return playerAt(now);
      return room && { position: whereIs(room, now), paused: room.paused, at: now };
    },
    room: (now: number): Moment | null =>
      room && { position: whereIs(room, now), paused: room.paused, at: now },
  };
}

export type RoomSync = ReturnType<typeof createRoomSync>;
