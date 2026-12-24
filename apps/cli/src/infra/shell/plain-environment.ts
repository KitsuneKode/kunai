// What the terminal and the environment say about plain, line-by-line output

const OFF_VALUES = new Set(["0", "false", "off", "no"]);

/** A screen reader or a dumb terminal cannot follow anything else. */
export function terminalRequiresPlainMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.INK_SCREEN_READER === "true" || env.TERM === "dumb";
}

/** What the environment settles, or null when it leaves it to the person's setting. */
export function plainModeFromEnvironment(env: NodeJS.ProcessEnv = process.env): boolean | null {
  if (terminalRequiresPlainMode(env)) return true;
  const raw = env.KUNAI_PLAIN?.trim().toLowerCase() ?? "";
  return raw === "" ? null : !OFF_VALUES.has(raw);
}
