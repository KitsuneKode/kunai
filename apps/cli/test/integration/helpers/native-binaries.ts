import { discoverVlcBinary } from "@/infra/player/vlc/vlc-launch";

/**
 * The real players and tools native integration tests drive.
 *
 * A native test decides run-or-skip when its module loads; resolving through
 * this function keeps the lookup in one place instead of a copy per test
 * file. CI installs mpv and ffmpeg on Linux and macOS; VLC runs where it is
 * installed, found the way the app finds it, since macOS and Windows keep it
 * off PATH. `KUNAI_REQUIRE_NATIVE` is for a job that installed the tools
 * itself: there a missing one is a failure, not a skip that passes.
 */
export function nativeBinary(name: "mpv" | "ffmpeg" | "vlc"): string | null {
  const found = name === "vlc" ? discoverVlcBinary() : Bun.which(name);
  if (!found && process.env.KUNAI_REQUIRE_NATIVE === "1") {
    throw new Error(`${name} was not found, and this run needs it.`);
  }
  return found;
}
