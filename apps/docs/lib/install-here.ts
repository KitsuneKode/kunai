import { copyAndAnnounce } from "./clipboard-copy";
import { CANONICAL_INSTALL, NATIVE_INSTALL_PS1 } from "./install-commands";

/** The two commands a visitor can be given. */
export const INSTALL = { unix: CANONICAL_INSTALL, windows: NATIVE_INSTALL_PS1 } as const;
export type System = keyof typeof INSTALL;

export const systemOf = (userAgent: string): System =>
  /Windows/i.test(userAgent) ? "windows" : "unix";

/** Copies the command and lets the page know, so Kanna can be pleased about it. */
export const copyInstall = (system: System, onCopied: () => void): Promise<boolean> =>
  copyAndAnnounce(INSTALL[system], "install", {
    writeText: (value) => navigator.clipboard.writeText(value),
    onCopied,
    announce: (label) =>
      window.dispatchEvent(new CustomEvent("kunai:copied", { detail: { label } })),
  });
