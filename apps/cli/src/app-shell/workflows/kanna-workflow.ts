import {
  companionFallbackGlyph,
  companionMode,
  companionToggleable,
} from "@/app-shell/companion-policy";
import { callKanna } from "@/app-shell/kanna/roaming";
import type { Container } from "@/container";

function say(container: Container, note: string): "handled" {
  container.stateManager.dispatch({ type: "SET_PLAYBACK_FEEDBACK", note });
  return "handled";
}

async function setKanna(container: Container, next: "auto" | "off"): Promise<"handled"> {
  if (!companionToggleable()) {
    return say(container, "KUNAI_PET decides this for now. Unset it to change her here.");
  }
  // The companion policy reads the stored choice live, so she comes and goes on
  // the next render without a restart.
  await container.config.update({ companionPet: next });
  await container.config.save();
  return say(
    container,
    next === "off"
      ? "Kanna is resting. /kanna brings her back."
      : `${companionFallbackGlyph()} Kanna is back.`,
  );
}

/** `/pet`: hide her, or bring her back. */
export function toggleKanna(container: Container): Promise<"handled"> {
  return setKanna(container, container.config.companionPet === "off" ? "auto" : "off");
}

/** `/kanna`: come here. It never sends her away. */
export async function bringKanna(container: Container): Promise<"handled"> {
  if (container.config.companionPet === "off") return setKanna(container, "auto");
  if (callKanna()) return "handled";
  return say(
    container,
    companionMode() === "off"
      ? "KUNAI_PET decides this for now. Unset it to change her here."
      : `${companionFallbackGlyph()} She walks about in a larger Kitty or Ghostty window. Here she shows up while you wait.`,
  );
}
