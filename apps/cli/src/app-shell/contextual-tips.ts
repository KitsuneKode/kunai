// =============================================================================
// Contextual tips — shell half
//
// Domain owns trigger → tip matching (`domain/session/contextual-tips`). This
// module owns the three things the shell contributes:
//
//   - copy: binding id → the real rendered key → the one-line `tip:` string
//   - arming: `notePaletteCommand` runs the gates (enabled, once-ever, no
//     overlay owns focus), persists the seen id, then emits the line
//   - delivery: a single listener the root shell registers; the line lands on
//     the same transient row toasts and kanna lines already use
// =============================================================================

import type { Container } from "@/container";
import type { AppCommandId } from "@/domain/session/command-registry";
import {
  CONTEXTUAL_TIPS,
  contextualTipEligible,
  contextualTipForCommand,
  MOMENT_TIPS,
  type ContextualTip,
  type ContextualTipMoment,
  type ContextualTipSurface,
} from "@/domain/session/contextual-tips";
import { settleUpdates } from "@/services/notifications/settle-notices";
import { parseCanonicalVersion } from "@/services/update/version";

import { bindingKeys, KEYBINDINGS } from "./keybindings";
import { hasNewsFor, WHATS_NEW } from "./whats-new";

/**
 * The one-line hint for a tip, or null when the tip names a binding id that no
 * longer exists — a renamed binding must never render a dangling `Tip: `.
 */
export function contextualTipLine(tip: ContextualTip): string | null {
  if (tip.bindingId === undefined) return `Tip: ${tip.teach}`;
  const binding = KEYBINDINGS.find((candidate) => candidate.id === tip.bindingId);
  if (!binding) return null;
  return `Tip: ${bindingKeys(binding).split(", ")[0]} ${tip.teach}`;
}

type ContextualTipListener = (line: string) => void;

let tipListener: ContextualTipListener | null = null;

/** The root shell registers one line sink; surfaces only arm, never render. */
export function setContextualTipListener(listener: ContextualTipListener | null): void {
  tipListener = listener;
}

/**
 * Called when the user picks a command out of the `/` palette — the exact
 * "did it the long way" moment. Bound per surface with its tip surface so the
 * shortcut being taught is one that actually works there.
 *
 * Gates run in this order: a tip exists for the command in this context →
 * tips are enabled → no overlay or picker owns focus → the id is unseen. The
 * seen id is persisted before the line emits, so a crash between the two can
 * only ever cost a tip, never repeat one.
 */
export function notePaletteCommand(
  container: Container,
  surface: ContextualTipSurface,
  commandId: AppCommandId,
): void {
  const tip = contextualTipForCommand(commandId, surface);
  const line = tip && contextualTipLine(tip);
  if (tip && line && claimTip(container, tip.id)) tipListener?.(line);
}

/** One line at the moment it helps, once ever. Gated and remembered like the rest. */
export function noteTipMoment(container: Container, moment: ContextualTipMoment): void {
  const tip = MOMENT_TIPS[moment];
  if (moment === "player-opened") {
    // A player that cannot show it keeps the tip for one that can.
    const player = container.playerControl.getActive();
    if (player?.showOsdMessage && claimTip(container, tip.id)) {
      void player.showOsdMessage(tip.teach, 5_000).catch(() => undefined);
    }
    return;
  }
  if (claimTip(container, tip.id)) tipListener?.(`Tip: ${tip.teach}`);
}

// Home remounts after playback. Check the inbox once per running instance.
const checked = new WeakSet<Container>();

/** A ready-to-restart notice expires even when the running version was seen before. */
export async function noteWhatsNew(container: Container): Promise<void> {
  const { config, updateService, stateManager } = container;
  const listener = tipListener;
  if (checked.has(container) || !listener || stateManager.getState().activeModals.length) return;
  const version = parseCanonicalVersion(updateService.currentVersion);
  if (!version) return;
  checked.add(container);
  try {
    const restarted = settleUpdates(container);
    const news = hasNewsFor(version);
    const id = "whats-new:" + WHATS_NEW.version;
    const unseen = news && !config.seenTips.includes(id);
    const claim = await config.claimOpenedVersion(version, news ? id : undefined);
    if (
      claim === "seen" ||
      !config.tipsEnabled ||
      listener !== tipListener ||
      stateManager.getState().activeModals.length
    )
      return;
    if (claim === "upgrade" || restarted) {
      listener("Updated to Kunai " + version + (news ? " · /new" : ""));
    } else if (unseen && container.historyRepository.listRecent(1).length) {
      listener("Kunai " + version + " · /new");
    }
  } catch {
    // An unavailable profile must not prevent browsing. Retry on the next Home mount.
    checked.delete(container);
  }
}

/** What a surface needs to teach: palette picks and first times. */
export function tipHandlers(container: Container, surface: ContextualTipSurface) {
  return {
    onPaletteCommand: (commandId: AppCommandId) =>
      notePaletteCommand(container, surface, commandId),
    onTipMoment: (moment: ContextualTipMoment) => noteTipMoment(container, moment),
  };
}

/** True once per tip, ever, and only while tips are on and nothing covers the screen. */
function claimTip(container: Container, id: string): boolean {
  const config = container.config;
  const overlayOpen = container.stateManager.getState().activeModals.length > 0;
  if (
    !contextualTipEligible(
      { id },
      { tipsEnabled: config.tipsEnabled, seenTips: config.seenTips, overlayOpen },
    )
  ) {
    return false;
  }

  // update() is memory-only; save() is what makes the tip once-ever across
  // restarts. Fire-and-forget matches how other shell-owned config writes go.
  void config
    .update({ seenTips: [...config.seenTips, id] })
    .then(() => config.save())
    .catch(() => undefined);
  return true;
}

export type ContextualTipCatalogEntry = {
  readonly id: string;
  readonly line: string;
  readonly seen: boolean;
};

/** Every tip with its rendered line and seen state — the settings "see all" row. */
export function contextualTipCatalog(
  seenTips: readonly string[],
): readonly ContextualTipCatalogEntry[] {
  const moments = Object.values(MOMENT_TIPS).map((tip) => ({
    id: tip.id,
    line: `Tip: ${tip.teach}`,
    seen: seenTips.includes(tip.id),
  }));
  return [
    ...CONTEXTUAL_TIPS.flatMap((tip) => {
      const line = contextualTipLine(tip);
      if (!line) return [];
      return [{ id: tip.id, line, seen: seenTips.includes(tip.id) }];
    }),
    ...moments,
  ];
}
