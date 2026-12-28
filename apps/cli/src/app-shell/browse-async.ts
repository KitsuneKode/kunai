export type BrowseMutationResult =
  /**
   * `note` is the operation's own account of what happened, which overrides the
   * caller's fixed success message. A toggle cannot be described by a constant:
   * "Updated favourites" was shown for both adding and removing, and said
   * nothing about whether the change could reach a tracker.
   */
  { readonly ok: true; readonly note?: string } | { readonly ok: false; readonly message: string };

export function createLatestRequestGate() {
  let current: AbortController | undefined;
  function invalidate() {
    current?.abort();
    current = undefined;
  }
  return {
    begin(): AbortSignal {
      invalidate();
      current = new AbortController();
      return current.signal;
    },
    isCurrent(request: AbortSignal): boolean {
      return current?.signal === request;
    },
    invalidate,
  };
}

export async function runBrowseMutation(
  operation: () => Promise<string | void> | string | void,
): Promise<BrowseMutationResult> {
  try {
    const note = await operation();
    // An empty note means the screen already says it.
    return typeof note === "string" ? { ok: true, note } : { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Action failed",
    };
  }
}
