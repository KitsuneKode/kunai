import { parseKunaiHandoffUrl } from "@/app/bootstrap/handoff-url";
import type { Container } from "@/container";
import {
  parseKunaiShareUrl,
  parsePlaybackTargetRef,
  type KunaiShareAction,
  type PlaybackTargetRef,
} from "@/domain/share/playback-target-ref";
import { parseRoom } from "@/domain/together/room";

export type PendingShareLaunch = {
  readonly action: KunaiShareAction;
  readonly ref: PlaybackTargetRef;
  /** Typed here, so it runs without asking. */
  readonly trusted: boolean;
};

type ShareArgs = {
  readonly openUrl?: string;
  readonly handoffUrl?: string;
  readonly join?: string;
};

export type ShareLaunchReading =
  | { readonly launch: PendingShareLaunch | null }
  | { readonly error: string };

/** The link in `--open`, `--handoff-url` or `--join`. Reads only, so `--dry-run` can use it. */
export function readShareLaunch({ openUrl, handoffUrl, join }: ShareArgs): ShareLaunchReading {
  if (openUrl) {
    const parsed = parseKunaiShareUrl(openUrl);
    return parsed
      ? { launch: { ...parsed, trusted: true } }
      : { error: "Invalid kunai:// share URL passed to --open." };
  }
  if (handoffUrl) {
    const handoff = parseKunaiHandoffUrl(handoffUrl);
    return handoff
      ? { launch: { action: handoff.action, ref: handoff.ref, trusted: false } }
      : { error: "Invalid kunai:// handoff URL. Refusing to run external action." };
  }
  if (!join) return { launch: null };
  const ref = parsePlaybackTargetRef(join);
  if (ref?.room) return { launch: { action: "play", ref, trusted: true } };
  if (ref || /^\w+:\/\//.test(join))
    return { error: "The link passed to --join has no room in it." };
  return parseRoom(join, "")
    ? { launch: null }
    : { error: "Invalid room passed to --join. Room names have up to 35 letters." };
}

/** Ask about a bare room from `--join`. A link asks when its title is about to play. */
export async function joinRoomFromFlag(
  { join }: ShareArgs,
  {
    config,
    invite,
    answerInvite,
  }: Pick<Container["watchTogether"], "invite" | "answerInvite"> & {
    readonly config: Pick<Container["config"], "watchTogether">;
  },
): Promise<void> {
  if (!join || parsePlaybackTargetRef(join)) return;
  const room = parseRoom(join, config.watchTogether.server);
  if (!room) return;
  invite(room);
  await answerInvite();
}
