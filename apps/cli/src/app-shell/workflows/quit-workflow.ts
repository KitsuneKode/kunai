// Every deliberate way out of Kunai: `/quit`, and quitting from any surface
//
// Ctrl+C does not come through here. It leaves at once and asks nothing.

import type { Container } from "@/container";

import { askToCountInstall } from "./first-run";

export async function resolveQuit(container: Container): Promise<"handled" | "quit"> {
  const result = await settleDownloads(container);
  if (result === "quit") await askToCountInstall(container);
  return result;
}

async function settleDownloads(container: Container): Promise<"handled" | "quit"> {
  if (!container.downloadService.hasActiveJobs()) {
    return "quit";
  }

  const { openListShell } = await import("../ink-shell");
  const choice = await openListShell({
    title: "Still downloading",
    subtitle: "What should happen to your downloads?",
    options: [
      {
        value: "keep" as const,
        label: "Quit, and carry on next time",
        detail: "They start again when you open Kunai",
      },
      {
        value: "wait" as const,
        label: "Finish them, then quit",
      },
      {
        value: "cancel" as const,
        label: "Cancel them and quit",
        detail: "Removes the unfinished files",
      },
      {
        value: "stay" as const,
        label: "Stay in Kunai",
      },
    ],
  });

  if (!choice || choice === "stay") {
    return "handled";
  }

  if (choice === "wait") {
    await container.downloadService.drainQueue();
    return "quit";
  }

  if (choice === "cancel") {
    for (const job of container.downloadService.listActive(200)) {
      await container.downloadService.abort(job.id);
    }
    return "quit";
  }

  return "quit";
}
