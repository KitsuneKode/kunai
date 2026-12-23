/** A write that failed because the window it went to has been closed. */
export function isClosedTerminal(cause: unknown): boolean {
  return (
    cause instanceof Error && "code" in cause && (cause.code === "EIO" || cause.code === "ENXIO")
  );
}
