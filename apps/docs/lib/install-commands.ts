/**
 * Canonical install commands and 0.3.0 public-truth install hierarchy.
 *
 * Native binary is the preferred end-user path. Bun/npm globals are secondary.
 * Source checkout is contributor-oriented.
 */
export const NATIVE_INSTALL_SH =
  "curl -fsSL https://kunai.kitsunekode.in/install.sh | bash" as const;

export const NATIVE_INSTALL_PS1 = "irm https://kunai.kitsunekode.in/install.ps1 | iex" as const;

export const NPM_PACKAGE_NAME = "@kitsunekode/kunai" as const;
export const NPM_PACKAGE_URL = `https://www.npmjs.com/package/${NPM_PACKAGE_NAME}` as const;
/** Its own release, made by the `Android release` workflow. Change it once a newer one is out. */
export const ANDROID_APP_URL =
  "https://github.com/KitsuneKode/kunai/releases/download/android-v0.6.0/Kunai.apk" as const;
export const GITHUB_RELEASES_URL = "https://github.com/KitsuneKode/kunai/releases/latest" as const;

export const BUN_GLOBAL_INSTALL = `bun install -g ${NPM_PACKAGE_NAME}` as const;
export const NPM_GLOBAL_INSTALL = `npm install -g ${NPM_PACKAGE_NAME}` as const;

/** Preferred public install command for 0.3.0 (native binary bootstrap). */
export const PREFERRED_INSTALL = NATIVE_INSTALL_SH;

/** Public home/docs install command — native binary for 0.3.0 (Linux/macOS). */
export const CANONICAL_INSTALL = PREFERRED_INSTALL;

export const CANONICAL_SETUP = "kunai --setup" as const;
export const VERSION_CHECK = "kunai --version" as const;
export const MPV_VERSION_CHECK = "mpv --version" as const;
export const FIRST_SEARCH = 'kunai -S "Dune"' as const;
export const PRIMARY_UPGRADE = "kunai upgrade" as const;

/** OS-split native bootstrap commands (script differs; binary channel is the same). */
export const NATIVE_INSTALL_BY_OS = {
  linux: NATIVE_INSTALL_SH,
  macos: NATIVE_INSTALL_SH,
  windows: NATIVE_INSTALL_PS1,
} as const;

export type NativeInstallOs = keyof typeof NATIVE_INSTALL_BY_OS;

/** Public install hierarchy: preferred → contributor. */
export const INSTALL_HIERARCHY = ["native", "bun", "npm", "source"] as const;

/** README / getting-started quick start sequence for 0.3.0. */
export const QUICK_START_COMMANDS = [
  NATIVE_INSTALL_SH,
  VERSION_CHECK,
  MPV_VERSION_CHECK,
  CANONICAL_SETUP,
  FIRST_SEARCH,
] as const;
