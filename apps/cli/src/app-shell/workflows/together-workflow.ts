import { chooseFromListShell, chooseTextInputShell, type ShellOption } from "@/app-shell/pickers";
import { describePeople } from "@/app-shell/together-label";
import type { Container } from "@/container";
import { showsEpisodeLabel } from "@/domain/media/content-kind";
import {
  encodePlaybackTargetWebUrl,
  parsePlaybackTargetRef,
  type WatchRoomRef,
} from "@/domain/share/playback-target-ref";
import { buildShareRefFromTitleContext } from "@/domain/share/share-ref-from-title-context";
import {
  cleanName,
  isOperatorRoom,
  MAX_NAME,
  newRoomName,
  parseRoom,
  serverForNewRoom,
  splitServer,
} from "@/domain/together/room";
import { copyToClipboard } from "@/infra/clipboard";
import { roomWords } from "@/services/together/room-words";

const random = (below: number) => {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return value % below;
};

/** Words for the screen: on the room's line while something plays, else where notes go. */
function tell({ stateManager, watchTogether }: Container, note: string): void {
  watchTogether.note(note);
  stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", note });
}

/** Something the person has to see before going on. */
async function explain(words: string): Promise<void> {
  await chooseFromListShell({
    title: "Watch together",
    subtitle: words,
    filter: "never",
    options: [{ value: true, label: "OK" }],
  });
}

/** Why there can be no room here, or null. */
function whyNot({ watchTogether, config, stateManager }: Container): string | null {
  if (!watchTogether.supported) {
    return "Watching together needs mpv or VLC on a computer. Kunai cannot steer this player.";
  }
  if (config.getRaw().offlineMode)
    return "Watching together needs the internet. Offline mode is on.";
  return stateManager.getState().videoMeta?.liveStatus === "live"
    ? "A live stream has no shared place to jump to, so there is nothing to keep together."
    : null;
}

/** Who sees what, said before anything is sent. */
function whoSees(container: Container, server: string): string {
  const { name, hideTitle } = container.config.getRaw().watchTogether;
  const what = hideTitle ? "a code for the title" : "the title";
  const { host } = splitServer(server);
  return `Whoever runs ${host} and everyone in the room see the name ${cleanName(name)} and ${what}`;
}

type Preference = "name" | "title";

function preferenceRows(container: Container): ShellOption<Preference>[] {
  const { name, hideTitle } = container.config.getRaw().watchTogether;
  return [
    { value: "name", label: `Your name: ${cleanName(name)}`, detail: "Pick what the others see" },
    {
      value: "title",
      label: hideTitle ? "Title: sent as a code" : "Title: shown to the room",
      detail: hideTitle
        ? "Only people with the same title can tell what it is"
        : "Enter sends a code instead",
    },
  ];
}

async function changePreference(container: Container, which: Preference): Promise<void> {
  const { config } = container;
  const { watchTogether } = config.getRaw();
  if (which === "title") {
    await config.update({
      watchTogether: { ...watchTogether, hideTitle: !watchTogether.hideTitle },
    });
  } else {
    const typed = await chooseTextInputShell({
      title: "Your name in the room",
      subtitle: `Up to ${MAX_NAME} letters. It does not have to be your real name`,
      initialValue: cleanName(watchTogether.name),
      label: "Name",
    });
    if (typed === null) return;
    await config.update({ watchTogether: { ...watchTogether, name: cleanName(typed) } });
  }
  await config.save();
}

/** The link that opens what is on here and joins the room, or null without a title. */
function roomLink({ stateManager }: Container, room: WatchRoomRef): string | null {
  const { currentTitle: title, currentEpisode, mode } = stateManager.getState();
  if (!title) return null;
  const episode = currentEpisode && showsEpisodeLabel(title) ? currentEpisode : undefined;
  const ref = buildShareRefFromTitleContext({ title, mode, episode });
  return (
    ref && encodePlaybackTargetWebUrl({ ...ref, room }, "play", { posterUrl: title.posterUrl })
  );
}

async function copyRoomLink(container: Container, room: WatchRoomRef): Promise<void> {
  const link = roomLink(container, room);
  const address = link ?? `${room.server}/${room.name}`;
  if (await copyToClipboard(address)) {
    tell(container, `Room ${link ? "link" : "address"} copied. Send it to your friends`);
    return;
  }
  // No clipboard here, so the link itself has to be on the screen.
  const { openShareQrShell } = await import("@/app-shell/share-qr-shell");
  await openShareQrShell({ title: "Watch together", url: address, shortCode: null, copied: false });
}

/** Go in, asking for the password when the last try needed one. */
async function enter(container: Container, room: WatchRoomRef): Promise<void> {
  const { watchTogether } = container;
  const last = watchTogether.whyStopped();
  let password: string | undefined;
  if (last?.why.kind === "password" && last.server === room.server) {
    const typed = await chooseTextInputShell({
      title: "Password",
      subtitle: `${splitServer(room.server).host} did not let you in without it`,
      label: "Password",
    });
    if (typed === null) return;
    password = typed;
  }
  watchTogether.join(room, password);
  if (isOperatorRoom(room.name)) {
    await explain("Only this room's operators can pause and jump for everyone");
  }
}

/** `/together`: make or join a room, or see the one you are in. */
export async function openWatchTogether(container: Container): Promise<"handled"> {
  if (container.watchTogether.getState()) return await openRoom(container);
  const reason = whyNot(container);
  if (reason) {
    await explain(reason);
    return "handled";
  }
  const { config, stateManager } = container;
  const title = stateManager.getState().currentTitle;
  const server = serverForNewRoom(config.getRaw().watchTogether.server, random);
  for (;;) {
    const { wait } = config.getRaw().watchTogether;
    const picked = await chooseFromListShell<"make" | "join" | "wait" | Preference>({
      title: "Watch together",
      subtitle: whoSees(container, server),
      filter: "never",
      options: [
        ...(title
          ? [
              {
                value: "make" as const,
                label: "Make a room and copy its link",
                detail: "Each of you streams your own copy. Play, pause and jumps are shared",
              },
            ]
          : []),
        { value: "join", label: "Join a room", detail: "With a link or a room name" },
        ...preferenceRows(container),
        {
          value: "wait",
          label: wait ? "When someone loads: everyone waits" : "When someone loads: go on",
          detail: "For rooms you make",
        },
      ],
    });
    if (picked === null) return "handled";
    if (picked === "make") {
      const room = { name: newRoomName(random), server, wait };
      await enter(container, room);
      await copyRoomLink(container, room);
      return "handled";
    }
    if (picked === "join") {
      if (await joinTyped(container)) return "handled";
    } else if (picked === "wait") {
      await config.update({ watchTogether: { ...config.getRaw().watchTogether, wait: !wait } });
      await config.save();
    } else {
      await changePreference(container, picked);
    }
  }
}

async function joinTyped(container: Container): Promise<boolean> {
  const typed = await chooseTextInputShell({
    title: "Join a room",
    subtitle:
      "Paste a Kunai link, or type a Syncplay room. Add its server in front if it has its own",
    placeholder: "movie-night, or syncplay.pl:8999/movie-night",
    label: "Room",
  });
  if (typed === null) return false;
  const ref = parsePlaybackTargetRef(typed);
  if (ref && !ref.room) {
    await explain("That link opens a title, but has no room in it");
    return false;
  }
  if (ref) {
    // Opening it leaves the invite behind, and playing asks about it.
    const { openShareRef } = await import("@/app-shell/open-share-ref");
    await openShareRef(container, ref);
    return true;
  }
  const room = parseRoom(typed, container.config.getRaw().watchTogether.server);
  if (!room) {
    await explain("That is not a room name. They have up to 35 letters");
    return false;
  }
  return await askToJoin(container, room);
}

/** The question before joining someone's room. False when the person stays alone. */
export async function askToJoin(container: Container, room: WatchRoomRef): Promise<boolean> {
  const reason = whyNot(container);
  if (reason) {
    await explain(reason);
    return false;
  }
  for (;;) {
    const { name } = container.config.getRaw().watchTogether;
    const picked = await chooseFromListShell<"join" | "alone" | Preference>({
      title: "Watch together?",
      subtitle: whoSees(container, room.server),
      filter: "never",
      options: [
        { value: "join", label: `Join as ${cleanName(name)}`, detail: `Room ${room.name}` },
        ...preferenceRows(container),
        { value: "alone", label: "Watch alone", detail: "Nothing is sent" },
      ],
    });
    if (picked === null || picked === "alone") return false;
    if (picked === "join") {
      await enter(container, room);
      return true;
    }
    await changePreference(container, picked);
  }
}

async function openRoom(container: Container): Promise<"handled"> {
  const { watchTogether } = container;
  const state = watchTogether.getState();
  if (!state) return "handled";
  const { room, people, offer, chat, encrypted, connection, motd } = state;
  const { host } = splitServer(room.server);
  const link = connection === "on" ? `${encrypted ? "encrypted" : "not encrypted"}` : "connecting";
  const picked = await chooseFromListShell<"go" | "stay" | "copy" | "say" | "leave">({
    title: people.length > 0 ? describePeople(people) : "Watch together",
    subtitle: `Room ${room.name} on ${host}, ${link}${motd && `. The server says: ${motd}`}`,
    filter: "never",
    options: [
      ...(offer
        ? [
            { value: "go" as const, label: `Go to ${roomWords.episode(offer)} with ${offer.who}` },
            { value: "stay" as const, label: "Stay on this episode" },
          ]
        : []),
      { value: "copy", label: "Copy the room link" },
      ...(chat ? [{ value: "say" as const, label: "Say something" }] : []),
      { value: "leave", label: "Leave the room", detail: "Your video keeps playing" },
    ],
  });
  if (picked === "go" || picked === "stay") watchTogether.answer(picked);
  if (picked === "copy") await copyRoomLink(container, room);
  if (picked === "leave") leave(container);
  if (picked === "say") {
    const words = await chooseTextInputShell({
      title: "Say something",
      subtitle: "Everyone in the room sees it on their video",
      label: "Message",
    });
    if (words) watchTogether.chat(words);
  }
  return "handled";
}

function leave(container: Container): void {
  container.watchTogether.leave();
  tell(container, "You left the room");
}

/** One key: stay when the others go on, else leave. */
export async function leaveRoom(container: Container): Promise<"handled"> {
  const state = container.watchTogether.getState();
  if (state?.offer) {
    container.watchTogether.answer("stay");
    tell(container, "You stay on this episode");
  } else if (state?.goingTo) {
    // Meant for the offer that just ran out, not for the whole room.
    tell(container, `Going to ${roomWords.episode(state.goingTo)}. Leave the room from /together`);
  } else if (state) leave(container);
  else tell(container, "You are not in a room");
  return "handled";
}
