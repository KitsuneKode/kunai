// The container for the shell, which can ask about a room and open what it plays.
// The container itself loads no screens: the phone page is built from it too.

import { createContainer, type ContainerOptions, type Container } from "@/container";
import type { TogetherScreens } from "@/container/types";

const together: TogetherScreens = {
  async ask(container, room) {
    const { askToJoin } = await import("./workflows/together-workflow");
    await askToJoin(container, room);
  },
  open(container, launch) {
    void import("./palette-title-launch").then(({ launchPaletteTitle }) =>
      launchPaletteTitle(container, launch),
    );
  },
};

export function createShellContainer(options: ContainerOptions): Promise<Container> {
  return createContainer({ ...options, together });
}

export { disposeContainer } from "@/container";
