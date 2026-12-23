// The opening: by itself the first time Kunai is started, and on `/welcome`.

import { applySettingsToRuntime } from "@/app/bootstrap/apply-settings-to-runtime";
import type { Container } from "@/container";
import { createElement } from "react";

import { Opening, type OpeningAnswers } from "../opening/Opening";
import { mountRootContent } from "../root-content-state";
import { soundsPossible } from "../sound/sounds";
import { closeActiveOverlays } from "./first-run";

/** One writer per answer, and only for what someone picked. Never analytics. */
export async function playOpening(container: Container): Promise<void> {
  const { config } = container;
  const keep = async (change: { sounds?: boolean; openingSeen?: boolean }) => {
    await config.update(change);
    // Settings that cannot be written are no reason to hold up the film.
    void config.save().catch(() => {});
  };
  // Before the film, so quitting in the middle of it is an answer too.
  if (!config.openingSeen) await keep({ openingSeen: true });
  const answers = await mountRootContent<OpeningAnswers | null>({
    kind: "picker",
    ownsMachineVerdict: true,
    fallbackValue: null,
    renderContent: (finish) =>
      createElement(Opening, {
        mode: config.defaultMode,
        soundOn: config.sounds,
        canHear: soundsPossible(),
        onSound: (sounds) => void keep({ sounds }),
        onDone: finish,
      }),
  }).result;
  if (!answers) return;
  await applySettingsToRuntime({
    container,
    next: {
      ...(answers.theme ? { theme: answers.theme } : {}),
      ...(answers.mode ? { defaultMode: answers.mode } : {}),
    },
  });
}

/** Someone who typed a title at the prompt wants the title. It waits for them. */
export async function playOpeningOnce(container: Container, hasTarget: boolean): Promise<void> {
  if (hasTarget || container.config.openingSeen) return;
  await playOpening(container);
}

export async function replayOpening(container: Container): Promise<"handled"> {
  closeActiveOverlays(container);
  await playOpening(container);
  return "handled";
}
