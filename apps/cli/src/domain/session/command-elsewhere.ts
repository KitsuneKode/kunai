import { COMMAND_CONTEXTS, type AppCommandId } from "./command-registry";

/** Why a real command is not on offer here. A typed command never turns into a film search. */
export function commandElsewhereReason(id: AppCommandId): string {
  if (id === "search") return "Just start typing a title.";
  const during: readonly AppCommandId[] = COMMAND_CONTEXTS.activePlayback;
  const after: readonly AppCommandId[] = COMMAND_CONTEXTS.postPlayback;
  if (during.includes(id)) return "Works while a video plays.";
  if (after.includes(id)) return "Works after a video.";
  return "Works on the search page.";
}
