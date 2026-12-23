import { isatty } from "node:tty";

/** `isTTY` keeps what was true at the start; asking again tells whether the window is still there. */
const windowIsGone = () => process.stdout.isTTY === true && !isatty(1);

/** A failure that came from the window being closed. A failing disk reads the same but for that. */
export function isClosedTerminal(cause: unknown, isGone: () => boolean = windowIsGone): boolean {
  return (
    cause instanceof Error &&
    "code" in cause &&
    (cause.code === "EIO" || cause.code === "ENXIO") &&
    isGone()
  );
}
