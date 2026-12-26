// Watch together: one room, tied to whatever is playing here
//
// The room has one state: a place in the film, playing or paused. Everyone with
// the same film or episode open follows it. Someone on another episode, or
// still choosing, is in the room but leaves its state alone.

import type { WatchRoomRef } from "@/domain/share/playback-target-ref";
import { plainText, splitServer } from "@/domain/together/room";
import {
  fileName,
  hiddenFileName,
  lengthGap,
  matchFile,
  type FileMatch,
  type Watching,
} from "@/domain/together/watched-file";
import type {
  Later,
  SyncplayClient,
  SyncplayClientOptions,
  SyncplayStop,
} from "@/infra/syncplay/syncplay-client";
import type { RoomFile, RoomPerson } from "@/infra/syncplay/syncplay-messages";
import type { SyncplayNews } from "@/infra/syncplay/syncplay-protocol";

import { createRoomSync, type PlayerReading, type SyncMove } from "./room-sync";
import { roomWords, type RoomLine } from "./room-words";

const TICK_MS = 250;
/** Someone loads this long before the others stop for them. */
const WAIT_AFTER = 2.5;
/** And the others wait no longer than this. */
const WAIT_AT_MOST = 45;
/** A playing picture that has not moved for this long is loading, whatever the player says. */
const FROZEN_AFTER = 1;
const OFFER_SECONDS = 10;
const LINE_SECONDS = 8;
const LONGEST_NAME = 32;
const LONGEST_LINE = 300;

export type RoomPlayer = {
  /** The same object for as long as the same file is open. */
  readonly file: object;
  readonly read: () => PlayerReading | null;
  readonly move: (move: SyncMove) => void;
};

export type EpisodeRef = { readonly season: number; readonly episode: number };

export type RoomMember = {
  readonly name: string;
  readonly me: boolean;
  readonly doing: "watching" | "loading" | "elsewhere" | "nothing";
  /** Their episode or title when it is not the one here. */
  readonly file: string | null;
};

export type EpisodeOffer = EpisodeRef & { readonly who: string; readonly secondsLeft: number };

export type RoomState = {
  readonly room: WatchRoomRef;
  readonly connection: "joining" | "on" | "lost";
  readonly encrypted: boolean;
  readonly people: readonly RoomMember[];
  readonly line: RoomLine | null;
  readonly offer: EpisodeOffer | null;
  /** The offer was taken, and that episode is being opened. */
  readonly goingTo: EpisodeRef | null;
  /** Whether the server passes messages on. */
  readonly chat: boolean;
  /** What the server's owner wants people to read. */
  readonly motd: string;
};

export type JoinOptions = {
  readonly room: WatchRoomRef;
  readonly name: string;
  readonly password?: string;
  readonly hideTitle: boolean;
};

export type WatchTogetherDeps = {
  readonly connect: (options: SyncplayClientOptions) => SyncplayClient;
  readonly player: () => RoomPlayer | null;
  /** What is open here, or being opened. */
  readonly watching: () => Watching | null;
  /** A video is being found or opened. */
  readonly opening: () => boolean;
  readonly goTo: (episode: EpisodeRef) => void;
  /** Show one line wherever the person is looking. */
  readonly say: (words: string) => void;
  readonly now: () => number;
  readonly later: Later;
  readonly log?: (what: string, detail: Record<string, string | number | boolean | null>) => void;
};

type Seat = {
  file: RoomFile | null;
  /** The file they had before this one. */
  before?: string;
  ready: boolean | null;
  kunai: boolean;
};

const isSame = (match: FileMatch) => match.kind === "same" || match.kind === "unknown";

export function createWatchTogether(deps: WatchTogetherDeps) {
  const listeners = new Set<() => void>();
  let state: RoomState | null = null;
  let stopped: { readonly why: SyncplayStop; readonly server: string } | null = null;
  let joined: JoinOptions | null = null;
  let client: SyncplayClient | null = null;
  let callOffTick = () => {};

  let sync = createRoomSync();
  let me = "";
  let seats = new Map<string, Seat>();
  /** The server has said who is here since the last time we connected. */
  let known = false;
  let file: object | null = null;
  let fileKey = "";
  /** The file the room knows we are opening. */
  let announced = "";
  /** Followed the room with the previous file, so the next one takes it along. */
  let movedOn = false;
  /** Whose other film or episode the room is following without us. */
  let leader: string | null = null;
  let offer: { who: string; at: EpisodeRef; until: number } | null = null;
  let declined = "";
  let lineUntil = 0;
  let moved = { position: -1, at: 0 };
  let loadingSince: number | null = null;
  /** The room stands still because of us, since then. */
  let held: number | null = null;
  /** We are ready, but someone else was not, so the room still waits for us to start it. */
  let owed: number | null = null;
  /** Someone pressed play without waiting, so this once we don't stop them again. */
  let waived = false;
  let saidReady: boolean | null = null;
  /** Who the room stands still for. */
  let waitedFor: string | null = null;
  const gapsSaid = new Set<string>();

  const seconds = () => deps.now() / 1_000;
  /** The server adds "_" to a name that is taken in any of its rooms, not only in this one. */
  const shown = (name: string) => {
    const bare = name.replace(/_+$/, "");
    const alone = ![...seats.keys()].some(
      (other) => other !== name && other.replace(/_+$/, "") === bare,
    );
    return plainText(alone ? bare : name, LONGEST_NAME) || "Someone";
  };
  const show = (change: Partial<RoomState>) => {
    if (!state) return;
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const say = (words: string, aloud = true) => {
    lineUntil = seconds() + LINE_SECONDS;
    show({ line: { words } });
    if (aloud) deps.say(words);
  };
  const run = (moves: readonly SyncMove[]) => {
    const player = moves.length > 0 ? deps.player() : null;
    for (const move of moves) {
      deps.log?.("move", {
        kind: move.kind,
        value: move.kind === "go" ? move.to : move.kind === "rate" ? move.rate : move.paused,
      });
      player?.move(move);
    }
  };

  const matchOf = (seat: Seat | undefined, mine: Watching | null): FileMatch =>
    seat?.file && mine
      ? matchFile(seat.file.name, mine, { before: seat.before, trusted: seat.kunai })
      : { kind: "other" };
  const others = () => [...seats].filter(([name]) => name !== me);
  const company = (mine: Watching | null) =>
    others().filter(([, seat]) => isSame(matchOf(seat, mine)));

  const refresh = () => {
    const mine = deps.watching();
    const people = [...seats].map(([name, seat]): RoomMember => {
      const own = name === me;
      const match = own ? ({ kind: "same" } as const) : matchOf(seat, mine);
      const loading = own ? loadingSince !== null : seat.kunai && seat.ready === false;
      return {
        name: shown(name),
        me: own,
        doing:
          !seat.file && !own
            ? "nothing"
            : !isSame(match)
              ? "elsewhere"
              : loading
                ? "loading"
                : "watching",
        file:
          match.kind === "episode"
            ? roomWords.episode(match)
            : match.kind === "other" && seat.file
              ? plainText(seat.file.name, 60)
              : null,
      };
    });
    show({ people });
  };

  const setReady = (ready: boolean) => {
    if (saidReady === ready) return;
    saidReady = ready;
    client?.ready(ready);
  };
  const sayFile = (duration: number) => {
    const mine = deps.watching();
    if (!mine || !joined) return;
    const name = fileName(mine);
    client?.file({ name: joined.hideTitle ? hiddenFileName(name) : name, duration });
  };
  const apart = () => {
    if (held !== null || owed !== null) letGo(true);
    run(sync.apart());
  };

  const compareLengths = (mine: number) => {
    for (const [name, seat] of company(deps.watching())) {
      const gap = seat.file && lengthGap(seat.file.duration, mine);
      const key = `${name} ${seat.file?.duration} ${mine}`;
      if (!gap || gapsSaid.has(key)) continue;
      gapsSaid.add(key);
      say(roomWords.lengthDiffers(shown(name), gap));
    }
  };

  const makeOffer = (name: string, { season, episode }: EpisodeRef) => {
    const at = { season, episode };
    const key = roomWords.episode(at);
    const mine = deps.watching()?.episode;
    if (key === declined || (mine && roomWords.episode(mine) === key)) return;
    if (offer && roomWords.episode(offer.at) === key) return;
    offer = { who: shown(name), at, until: seconds() + OFFER_SECONDS };
    deps.say(roomWords.offer(offer.who, at));
    showOffer();
  };
  const showOffer = () => {
    const left = offer ? Math.max(0, Math.ceil(offer.until - seconds())) : 0;
    if ((state?.offer?.secondsLeft ?? null) === (offer ? left : null)) return;
    show({ offer: offer && { ...offer.at, who: offer.who, secondsLeft: left } });
  };

  /** Follow the room, take it along, or leave it alone. `arrival` when someone came to our file. */
  const place = (arrival: boolean) => {
    if (!file || !known || sync.isTogether()) return;
    const mine = deps.watching();
    if (leader && !movedOn) {
      const seat = seats.get(leader);
      if (seat?.file && !isSame(matchOf(seat, mine))) return;
      leader = null;
    }
    // A file without a length is one that is still being opened.
    const playing = ([, seat]: readonly [string, Seat]) => (seat.file?.duration ?? 0) > 0;
    const withFile = others().filter(playing);
    const lead = () => {
      leader = null;
      sync.follow({ leading: true });
      client?.changed(true);
      deps.log?.("lead", {});
    };
    if (company(mine).some(playing)) {
      if (arrival) lead();
      else {
        leader = null;
        sync.follow({ leading: false });
        deps.log?.("follow", {});
      }
    } else if (withFile.length === 0) {
      lead();
    } else {
      const next = withFile
        .map(([name, seat]) => ({ name, match: matchOf(seat, mine) }))
        .find(({ match }) => match.kind === "episode");
      const busy = withFile.some(([, seat]) => seat.ready !== false || !seat.kunai);
      if (movedOn && (next || !busy)) lead();
      else if (next?.match.kind === "episode") makeOffer(next.name, next.match);
      else say(roomWords.othersElsewhere);
    }
    movedOn = false;
  };

  const attach = (player: RoomPlayer, reading: PlayerReading) => {
    file = player.file;
    announced = "";
    if (state?.goingTo) show({ goingTo: null });
    sync.newFile();
    sync.read(reading);
    // Whatever speed the last one had, the room has one.
    player.move({ kind: "rate", rate: 1 });
    moved = { position: reading.position, at: seconds() };
    sayFile(reading.duration);
    place(false);
    compareLengths(reading.duration);
    refresh();
  };
  const detach = () => {
    if (!file) return;
    file = null;
    movedOn = sync.isTogether();
    // Still holding the room, if we are: the next file may be loading already.
    run(sync.apart());
  };

  const someoneLoads = () =>
    company(deps.watching()).some(([, seat]) => seat.kunai && seat.ready === false);
  const letGo = (going = false) => {
    const alreadyOwed = owed !== null;
    held = null;
    owed = null;
    if (!alreadyOwed && deps.player()?.read()?.paused) return;
    if (!going && someoneLoads()) {
      owed = seconds();
      return;
    }
    run(sync.steer(false, seconds()));
    client?.changed(false);
  };

  const minePlaying = (): PlayerReading | null => {
    const player = deps.player();
    if (!player || player.file !== file) return null;
    const reading = player.read();
    if (!reading) return null;
    const now = seconds();
    if (reading.paused || Math.abs(reading.position - moved.position) > 0.01) {
      moved = { position: reading.position, at: now };
    }
    return now - moved.at > FROZEN_AFTER ? { ...reading, loading: true } : reading;
  };

  /** Look at the player. True when the person here did something, which is then sent. */
  const look = (): boolean => {
    const reading = minePlaying();
    if (!reading) return false;
    const change = held === null ? sync.read(reading) : null;
    if (held !== null) sync.read(reading);
    if (!change || !client || !known) return false;
    deps.log?.("changed", {
      paused: reading.paused,
      position: reading.position,
      seek: change.seek,
    });
    if (!reading.paused) owed = null;
    client.changed(change.seek);
    // What someone else did before this is over now.
    if (state?.line) show({ line: null });
    return true;
  };

  const waitForUs = (now: number) => {
    const reading = minePlaying();
    const loading = reading ? reading.loading : file === null && deps.opening();
    if (!loading) {
      loadingSince = null;
      waived = false;
      if (known) setReady(file !== null);
      if (held !== null) letGo();
      else if (owed !== null && (!someoneLoads() || now - owed >= WAIT_AT_MOST)) letGo(true);
      return;
    }
    loadingSince ??= now;
    if (now - loadingSince < WAIT_AFTER || !known) return;
    setReady(false);
    if (held !== null) {
      if (now - held < WAIT_AT_MOST) return;
      waived = true;
      letGo();
      return;
    }
    const room = sync.room(now);
    if (!joined?.room.wait || waived || leader || !room || room.paused) return;
    if (company(deps.watching()).length === 0) return;
    held = now;
    sync.steer(true, now);
    client?.changed(false);
  };

  const tick = () => {
    if (!client) return;
    callOffTick = deps.later(tick, TICK_MS);
    const now = seconds();
    const player = deps.player();
    const mine = deps.watching();
    const key = mine ? fileName(mine) : "";
    if (file && (player?.file !== file || key !== fileKey)) detach();
    if (key !== fileKey) {
      fileKey = key;
      declined = "";
      refresh();
    }
    if (known && !file && announced !== key && mine && deps.opening()) {
      // Said before it plays, so the others know what we are loading.
      announced = key;
      sayFile(0);
    }
    if (!file && player && mine) {
      const reading = player.read();
      if (reading && reading.duration > 0) attach(player, reading);
    }
    look();
    const wasLoading = loadingSince !== null;
    waitForUs(now);
    if (wasLoading !== (loadingSince !== null)) refresh();
    if (offer) {
      if (mine?.episode && roomWords.episode(mine.episode) === roomWords.episode(offer.at)) {
        offer = null;
      } else if (now >= offer.until) {
        answer("go");
      }
      showOffer();
    }
    if (state?.line && now >= lineUntil) show({ line: null });
  };

  const answer = (choice: "go" | "stay") => {
    if (!offer) return;
    const { at } = offer;
    offer = null;
    showOffer();
    if (choice === "go") {
      show({ goingTo: at });
      deps.goTo(at);
    } else declined = roomWords.episode(at);
  };

  const hearState = (news: Extract<SyncplayNews, { kind: "state" }>) => {
    const { state: play, age } = news;
    const now = seconds();
    const before = sync.room(now);
    const position = play.paused ? play.position : play.position + age;
    const moment = { position, paused: play.paused, at: now };
    const mine = play.by === me;
    const seat = play.by === null ? undefined : seats.get(play.by);
    const same = mine || !seat || isSame(matchOf(seat, deps.watching()));
    const turned = before !== null && before.paused !== play.paused;
    if (!mine && !same && play.by && seat?.file && (play.seek || turned)) {
      leader = play.by;
      if (sync.isTogether()) apart();
    }
    if (held !== null) {
      sync.note(moment);
      if (play.paused || mine) return;
      held = null;
      waived = true;
    }
    if (!play.paused) owed = null;
    // Pressing play for the room goes for whoever is loading but was not the one to stop it.
    if (!mine && turned && !play.paused && !play.seek && loadingSince !== null) waived = true;
    const busy = look();
    const told = sync.isTogether() && !busy && !mine && play.by !== null;
    run(sync.hear({ ...moment, seek: play.seek, mine: mine || !same }, now, busy));
    if (!told || (!turned && !play.seek)) return;
    const who = shown(play.by);
    const waiting = seat?.kunai === true && seat.ready === false;
    if (play.seek) say(roomWords.jumped(who, position));
    else if (!play.paused) say(waitedFor === who ? roomWords.ready(who) : roomWords.resumed(who));
    else say(waiting ? roomWords.waiting(who) : roomWords.paused(who));
    waitedFor = play.paused && waiting ? who : null;
  };

  const hearPerson = (news: Extract<SyncplayNews, { kind: "person" }>) => {
    const { name } = news;
    const who = shown(name);
    if (news.event === "left") {
      if (!seats.delete(name) || name === me) return;
      say(roomWords.left(who));
      place(true);
      refresh();
      return;
    }
    const mine = deps.watching();
    const old = seats.get(name);
    const wasWith = old !== undefined && old.file !== null && isSame(matchOf(old, mine));
    const seat: Seat = old ?? { file: null, ready: null, kunai: news.kunai };
    if (news.kunai) seat.kunai = true;
    if (news.file) {
      if (seat.file && seat.file.name !== news.file.name) seat.before = seat.file.name;
      seat.file = news.file;
    }
    seats.set(name, seat);
    if (name === me) return;
    if (news.event === "joined" && !old) say(roomWords.joined(who));
    if (news.file) {
      const match = matchOf(seat, mine);
      if (wasWith && match.kind === "episode") {
        // Their first state follows this message, and is about that episode.
        leader = name;
        apart();
        makeOffer(name, match);
      } else if (match.kind === "episode") {
        place(false);
      } else if (isSame(match)) {
        if (news.file.duration > 0) place(true);
        const reading = minePlaying();
        if (reading) compareLengths(reading.duration);
      } else if (wasWith) {
        say(roomWords.startedOther(who, plainText(news.file.name, 60)));
      }
    }
    refresh();
  };

  const hearPeople = (people: readonly RoomPerson[]) => {
    seats = new Map(
      people.map(({ name, file: theirs, ready, kunai }) => [name, { file: theirs, ready, kunai }]),
    );
    if (!known) {
      known = true;
      deps.log?.("people", { count: people.length });
      place(false);
      const reading = minePlaying();
      if (reading) compareLengths(reading.duration);
      const here = people.filter(({ name }) => name !== me).map(({ name }) => shown(name));
      say(here.length > 0 ? roomWords.inRoom(here) : roomWords.alone, false);
    }
    refresh();
  };

  const hear = (news: Parameters<SyncplayClientOptions["events"]["news"]>[0]) => {
    switch (news.kind) {
      case "welcome": {
        me = news.name;
        const reading = minePlaying();
        if (reading) sayFile(reading.duration);
        show({ chat: news.chat, motd: plainText(news.motd, LONGEST_LINE) });
        return;
      }
      case "people":
        return hearPeople(news.people);
      case "person":
        return hearPerson(news);
      case "ready": {
        const seat = seats.get(news.name);
        if (seat) seat.ready = news.ready;
        refresh();
        return;
      }
      case "chat":
        if (news.name !== me) say(`${shown(news.name)}: ${plainText(news.text, LONGEST_LINE)}`);
        return;
      case "state":
        return hearState(news);
    }
  };

  const disconnected = () => {
    known = false;
    announced = "";
    held = null;
    owed = null;
    saidReady = null;
    leader = null;
    // The film goes on. Whoever is still there says where when we are back.
    run(sync.apart());
    sync = createRoomSync();
    file = null;
    movedOn = false;
    seats = new Map();
  };

  const leave = () => {
    if (!client) return;
    if (held !== null || owed !== null) letGo(true);
    client.leave();
    client = null;
    callOffTick();
    disconnected();
    offer = null;
    declined = "";
    loadingSince = null;
    fileKey = "";
    joined = null;
    state = null;
    for (const listener of listeners) listener();
  };

  return {
    join(options: JoinOptions): void {
      leave();
      stopped = null;
      joined = options;
      gapsSaid.clear();
      state = {
        room: options.room,
        connection: "joining",
        encrypted: false,
        people: [],
        line: null,
        offer: null,
        goingTo: null,
        chat: false,
        motd: "",
      };
      client = deps.connect({
        server: splitServer(options.room.server),
        room: options.room.name,
        name: options.name,
        password: options.password,
        now: deps.now,
        later: deps.later,
        events: {
          news: hear,
          up: ({ encrypted }) => {
            deps.log?.("connected", { encrypted });
            show({ connection: "on", encrypted });
          },
          down: () => {
            deps.log?.("disconnected", {});
            const first = state?.connection === "on";
            disconnected();
            show({ connection: "lost", people: [] });
            if (first) say(roomWords.lost);
          },
          stopped: (why) => {
            deps.log?.("stopped", { why: why.kind });
            leave();
            deps.say(roomWords.stopped(why));
            stopped = { why, server: options.room.server };
            for (const listener of listeners) listener();
          },
          local: () => {
            const at = sync.report(seconds());
            return known && at
              ? { ...at, paused: held !== null || owed !== null || at.paused }
              : null;
          },
        },
      });
      for (const listener of listeners) listener();
      tick();
    },
    leave,
    answer,
    /** One line for the person here only. */
    note: (words: string) => say(words, false),
    chat(message: string): void {
      client?.chat(message);
      say(`${shown(me)}: ${plainText(message, LONGEST_LINE)}`, false);
    },
    /** Where the room is, when others there have this film or episode open. */
    startFor(mine: Watching): number | null {
      const room = sync.room(seconds());
      return known && room && company(mine).length > 0 ? room.position : null;
    },
    getState: () => state,
    /** Why the last room ended by itself. */
    whyStopped: () => stopped,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type WatchTogether = ReturnType<typeof createWatchTogether>;
