import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { buildCliHelpText, CliUsageError, parseCliArgs as parseArgs } from "@/cli-args";
import {
  effectivePlayerChoice,
  resolvePlayerMode,
  type SupportedPlayerPlatform,
} from "@/domain/playback/player-choice";
import { getKunaiPaths } from "@kunai/storage";

import { storageRootEnv } from "../helpers/storage-env";
import { removeTempDir } from "../support/remove-temp-dir";

test("buildCliHelpText describes canonical launch flags", () => {
  const help = buildCliHelpText("0.0.0-test");

  expect(help).toContain("Kunai 0.0.0-test");
  expect(help).toContain("-S, --search <query>");
  expect(help).toContain("--continue, --resume");
  expect(help).toContain("--install-protocol-handler");
  expect(help).toContain("Register the Linux-only kunai:// URL handler");
  expect(help).toContain("-y, --youtube");
  expect(help).toContain("--debug                Verbose redacted logging to ./logs.txt");
  expect(help).toContain(
    "--jump <n>             Auto-pick the n-th search result (1-based, with -S)",
  );
  expect(help).toContain("kunai doctor");
  expect(help).toContain("kunai doctor --json");
  expect(help).toContain("kunai rollback");
  expect(help).toContain("kunai rollback --list");
  expect(help).toContain("kunai rollback --to <ver>");
  expect(help).toContain("kunai rollback --dry-run");
  expect(help).toContain("kunai install");
  expect(help).toContain("kunai update ");
  expect(help).toContain("kunai upgrade");
  expect(help).toContain("kunai upgrade --check");
  expect(help).toContain("kunai uninstall");
});

test("every advertised player choice is supported on the named platform", () => {
  const line = buildCliHelpText("0.0.0-test")
    .split("\n")
    .find((row) => row.trimStart().startsWith("--player"));
  const entries = [...(line ?? "").matchAll(/(desktop|Android\/Termux) <([^>]+)>/g)];
  expect(entries.map((entry) => entry[1])).toEqual(["desktop", "Android/Termux"]);
  for (const [, label, choices = ""] of entries) {
    const platforms: readonly SupportedPlayerPlatform[] =
      label === "desktop" ? ["linux", "darwin", "win32", "other"] : ["android"];
    for (const choice of choices.split("|")) {
      const parsed = parseArgs(["--player", choice]).player ?? "auto";
      for (const platform of platforms) {
        const expected =
          label !== "desktop"
            ? "android-handoff"
            : choice === "vlc"
              ? "managed-vlc"
              : "managed-mpv";
        expect(resolvePlayerMode({ choice: parsed, platform }).kind).toBe(expected);
      }
    }
  }
});

test("parseArgs exposes an explicit player choice and leaves an absent flag unset", () => {
  // Unset, not "auto": the player saved in Settings applies when no flag is given.
  expect(parseArgs([]).player).toBeUndefined();
  expect(parseArgs(["--player", "auto"]).player).toBe("auto");
  expect(parseArgs(["--player", "mpv"]).player).toBe("mpv");
  expect(parseArgs(["--player", "vlc"]).player).toBe("vlc");
});

test("the flag wins, then the saved player, then auto", () => {
  expect(effectivePlayerChoice("mpv", "vlc")).toBe("mpv");
  expect(effectivePlayerChoice(undefined, "vlc")).toBe("vlc");
  expect(effectivePlayerChoice(undefined, undefined)).toBe("auto");
  // A hand-edited unknown value never fails startup.
  expect(effectivePlayerChoice(undefined, "potato")).toBe("auto");
});

test("parseArgs rejects unknown player choices", () => {
  expect(() => parseArgs(["--player", "potato"])).toThrow(/--player.*auto.*mpv.*vlc/i);
});

test("parseArgs treats --json as a known maintenance flag", () => {
  const args = parseArgs(["--json"]);
  // Doctor is routed in runCli before parseArgs; --json must not warn as unknown.
  expect(args).toBeDefined();
});

test("parseArgs treats rollback maintenance flags as known", () => {
  const listed = parseArgs(["--list"]);
  const toVersion = parseArgs(["--to", "1.2.3"]);
  // Rollback is routed in runCli before parseArgs; flags must not warn as unknown.
  expect(listed).toBeDefined();
  expect(toVersion).toBeDefined();
});

test("parseArgs supports --youtube launch mode", () => {
  const args = parseArgs(["--youtube", "-S", "lofi"]);

  expect(args.youtube).toBe(true);
  expect(args.anime).toBe(false);
  expect(args.search).toBe("lofi");
});

test("parseArgs prefers --youtube over --anime when both are set", () => {
  const args = parseArgs(["--youtube", "--anime"]);

  expect(args.youtube).toBe(true);
  expect(args.anime).toBe(false);
});

test("parseArgs supports download-only mode", () => {
  const args = parseArgs(["--download", "-S", "Dune", "--download-path", "/tmp/kunai"]);

  expect(args.download).toBe(true);
  expect(args.downloadPath).toBe("/tmp/kunai");
  expect(args.search).toBe("Dune");
});

test("parseArgs accepts tv as the TMDB series type alias", () => {
  const args = parseArgs(["-i", "76479", "-t", "tv"]);

  expect(args.id).toBe("76479");
  expect(args.type).toBe("series");
});

test("parseArgs supports startup entry routes", () => {
  const resume = parseArgs(["--resume"]);
  const continuePlayback = parseArgs(["--continue"]);
  const history = parseArgs(["--history"]);
  const offline = parseArgs(["--offline"]);
  const calendar = parseArgs(["--calendar"]);
  const random = parseArgs(["--random"]);
  const discover = parseArgs(["--discover"]);

  expect(resume.continuePlayback).toBe(true);
  expect(continuePlayback.continuePlayback).toBe(true);
  expect(history.history).toBe(true);
  expect(offline.offline).toBe(true);
  expect(calendar.initialRoute).toBe("calendar");
  expect(random.initialRoute).toBe("random");
  expect(discover.initialRoute).toBe("recommendation");
});

test("parseArgs supports structured debug traces", () => {
  const args = parseArgs(["--debug-json"]);

  expect(args.debug).toBe(true);
  expect(args.debugJson).toBe(true);
  expect(args.debugSession).toBe(false);
});

test("parseArgs supports developer debug session mode", () => {
  const args = parseArgs(["--debug-session", "-S", "Dune"]);

  expect(args.debug).toBe(true);
  expect(args.debugJson).toBe(true);
  expect(args.debugSession).toBe(true);
  expect(args.search).toBe("Dune");
});

/**
 * Deliberate behaviour change: `--zen` no longer implies `--quick`.
 *
 * This test previously asserted `args.quick === true`. `--quick` is not a
 * layout flag — `bootstrap-intent` reads it as "auto-pick result #1" — so zen
 * silently skipped the result list and played the top hit, while both `--help`
 * ("Almost nothing on screen, like ani-cli") and `docs/users/cli-reference.mdx`
 * describe zen as layout and list only `--jump`/`--quick` as auto-playing.
 *
 * Zen now sets chrome only. `--zen --quick` still composes for anyone who
 * wants both.
 */
test("parseArgs treats zen as layout only, not auto-selection", () => {
  const args = parseArgs(["--zen", "-S", "Dune"]);

  expect(args.zen).toBe(true);
  expect(args.minimal).toBe(true);
  expect(args.quick).toBe(false);
  expect(args.shellChrome).toBe("minimal");
});

test("parseArgs still composes zen with an explicit --quick", () => {
  const args = parseArgs(["--zen", "--quick", "-S", "Dune"]);

  expect(args.minimal).toBe(true);
  expect(args.quick).toBe(true);
  expect(args.shellChrome).toBe("minimal");
});

test("parseArgs accepts a protocol handoff URL without executing it", () => {
  const args = parseArgs(["--handoff-url", "kunai://play?cat=tmdb%3A438631&kind=movie"]);

  expect(args.handoffUrl).toBe("kunai://play?cat=tmdb%3A438631&kind=movie");
  expect(args.search).toBeUndefined();
});

test("parseArgs accepts a trusted --open share URL", () => {
  const args = parseArgs(["--open", "kunai://play?cat=tmdb%3A1399&kind=series&s=1&e=3&t=83"]);

  expect(args.openUrl).toBe("kunai://play?cat=tmdb%3A1399&kind=series&s=1&e=3&t=83");
  expect(args.handoffUrl).toBeUndefined();
});

test("parseArgs rejects --open combined with --handoff-url", () => {
  // Accepting both would silently upgrade whichever a tokenizing launcher
  // smuggled into argv — the untrusted channel must never ride on the trusted
  // one.
  expect(() =>
    parseArgs([
      "--open",
      "kunai://play?cat=tmdb%3A1399",
      "--handoff-url",
      "kunai://play?cat=tmdb%3A438631",
    ]),
  ).toThrow(CliUsageError);
  expect(() => parseArgs(["--join", "night", "--open", "kunai://play?cat=tmdb%3A1"])).toThrow(
    CliUsageError,
  );
  expect(parseArgs(["--join", "night"]).join).toBe("night");
});

test("parseArgs rejects whitespace inside a handoff URL", () => {
  // Whitespace in the value means a launcher tokenized extra argv into it —
  // refuse rather than let a smuggled flag ride in on the URL.
  expect(() => parseArgs(["--handoff-url", "kunai://play?cat=tmdb%3A1 --jump 2"])).toThrow(
    CliUsageError,
  );
  expect(() => parseArgs(["--handoff-url", "kunai://play?cat=tmdb%3A1\t--debug"])).toThrow(
    CliUsageError,
  );
});

test("parseArgs supports explicit local protocol handler installation", () => {
  const args = parseArgs(["--install-protocol-handler"]);

  expect(args.installProtocolHandler).toBe(true);
});

test("parseArgs supports dry-run protocol handler inspection", () => {
  const args = parseArgs(["--install-protocol-handler", "--dry-run"]);

  expect(args.installProtocolHandler).toBe(true);
  expect(args.dryRun).toBe(true);
});

test("parseArgs supports --jump <n> for hands-off first-result playback", () => {
  const args = parseArgs(["-S", "Dune", "--jump", "1"]);

  expect(args.search).toBe("Dune");
  expect(args.jump).toBe(1);
});

test("parseArgs parses a positive --jump index", () => {
  const args = parseArgs(["-S", "Dune", "--jump", "3"]);

  expect(args.jump).toBe(3);
});

test("parseArgs supports -q / --quick as hands-off first-result", () => {
  const quickShort = parseArgs(["-S", "Dune", "-q"]);
  const quickLong = parseArgs(["-S", "Dune", "--quick"]);

  expect(quickShort.search).toBe("Dune");
  expect(quickShort.quick).toBe(true);
  expect(quickLong.quick).toBe(true);
});

test("parseArgs ignores invalid --jump values without crashing", () => {
  const originalWarn = console.warn;
  const warnings: string[] = [];
  console.warn = ((message: string) => warnings.push(message)) as typeof console.warn;

  try {
    const negative = parseArgs(["-S", "Dune", "--jump", "-1"]);
    warnings.length = 0;
    const zero = parseArgs(["-S", "Dune", "--jump", "0"]);
    warnings.length = 0;
    const nonNumeric = parseArgs(["-S", "Dune", "--jump", "abc"]);
    warnings.length = 0;

    expect(negative.jump).toBeUndefined();
    expect(zero.jump).toBeUndefined();
    expect(nonNumeric.jump).toBeUndefined();
    // A missing value is a usage error — distinct from a consumed-but-invalid one.
    expect(() => parseArgs(["-S", "Dune", "--jump"])).toThrow(/--jump expected a value/);

    warnings.length = 0;
    parseArgs(["-S", "Dune", "--jump", "0"]);
    expect(warnings.join("; ")).toContain("--jump expects a positive result index; ignoring");

    warnings.length = 0;
    parseArgs(["-S", "Dune", "--jump", "abc"]);
    expect(warnings.join("; ")).toContain("--jump expects a positive result index; ignoring");
  } finally {
    console.warn = originalWarn;
  }
});

test("parseArgs treats a bare argument as a search query", () => {
  const single = parseArgs(["Dune"]);
  const multi = parseArgs(["Cowboy", "Bebop"]);

  expect(single.search).toBe("Dune");
  expect(multi.search).toBe("Cowboy Bebop");
});

test("parseArgs prefers an explicit -S over bare positionals", () => {
  const args = parseArgs(["-S", "Dune", "-a"]);

  expect(args.search).toBe("Dune");
  expect(args.anime).toBe(true);
});

test("parseArgs rejects a value flag followed by a known flag", () => {
  // `-S` with no value before `--anime` is a usage error — it must neither
  // capture "--anime" as the query nor silently drop the missing value.
  expect(() => parseArgs(["-S", "--anime"])).toThrow(CliUsageError);
  expect(() => parseArgs(["-S", "--anime"])).toThrow(/-S expected a value/);
});

test("parseArgs rejects a value flag at end of input", () => {
  expect(() => parseArgs(["--search"])).toThrow(/--search expected a value/);
});

test("parseArgs still consumes negative-looking values for --jump", () => {
  // `-1` is not a known flag, so it is consumed as the (invalid) jump value.
  const args = parseArgs(["--jump", "-1", "Dune"]);

  expect(args.jump).toBeUndefined();
  expect(args.search).toBe("Dune");
});

test("parseArgs rejects an unknown flag as a usage error", () => {
  expect(() => parseArgs(["--definitely-not-a-flag", "-S", "Dune", "-a"])).toThrow(CliUsageError);
  expect(() => parseArgs(["--tpyo", "--dry-run"])).toThrow(/unknown option --tpyo/);
});

test("parseArgs rejects an unknown flag without letting its value become the query", () => {
  // `--config` is not a Kunai flag. Before strict parsing it was dropped and
  // the next token — a filesystem path — became the search query.
  expect(() => parseArgs(["--config", "/tmp/x.json", "--dry-run"])).toThrow(
    /unknown option --config/,
  );
});

test("parseArgs rejects a mistyped subcommand as a usage error", () => {
  // `runCli` only dispatches maintenance commands in argv[0]; a near-miss in
  // the query slot must name the command the caller probably meant instead
  // of becoming a network search.
  expect(() => parseArgs(["doctro"])).toThrow(/Did you mean "kunai doctor"/);
  expect(() => parseArgs(["upgarde"])).toThrow(/Did you mean "kunai upgrade"/);
});

test("parseArgs rejects a subcommand buried behind flags", () => {
  // argv[0] is "--debug", so runCli never saw "doctor" — it must not become
  // the search query.
  expect(() => parseArgs(["--debug", "doctor"])).toThrow(/kunai doctor/);
});

test("parseArgs still treats ordinary words and multi-word positionals as queries", () => {
  expect(parseArgs(["shrae"]).search).toBe("shrae");
  expect(parseArgs(["doctors", "who"]).search).toBe("doctors who");
  expect(parseArgs(["tv"]).search).toBe("tv");
});

test("parseArgs routes --history / --offline / --continue to their bootstrap surfaces", () => {
  const history = parseArgs(["--history"]);
  const offline = parseArgs(["--offline"]);
  const continuePlayback = parseArgs(["--continue"]);

  // The boot path is the user-facing contract documented in the smoke matrix:
  // --history opens the history picker at startup, --offline opens the
  // completed-downloads picker, --continue resumes the newest unfinished
  // history entry. Each must set exactly one boolean so the bootstrap
  // dispatch is unambiguous.
  expect(history.history).toBe(true);
  expect(history.offline).toBe(false);
  expect(history.continuePlayback).toBe(false);

  expect(offline.offline).toBe(true);
  expect(offline.history).toBe(false);
  expect(offline.continuePlayback).toBe(false);

  expect(continuePlayback.continuePlayback).toBe(true);
  expect(continuePlayback.history).toBe(false);
  expect(continuePlayback.offline).toBe(false);
});

test("parseArgs validates -i/--id against the resolvable grammar", () => {
  // Bare ids are numeric TMDB ids; `tmdb:`/`anilist:`/`mal:` carry positive
  // integers and `youtube:` carries an opaque video/playlist id. Unknown
  // namespaces (`imdb:`, `crunchyroll:`) are NOT parse errors — the resolver
  // reports them as `id-unknown-namespace` (see direct-id-namespaces.test.ts).
  for (const bad of ["abc", "0", "-5", "anilist:abc", "anilist:", "mal:0", "tmdb:0"]) {
    expect(() => parseArgs(["-i", bad, "-t", "movie"])).toThrow(CliUsageError);
  }
  expect(() => parseArgs(["-i", "abc", "-t", "movie"])).toThrow(/invalid -i\/--id/);

  expect(parseArgs(["-i", "438631", "-t", "movie"]).id).toBe("438631");
  expect(parseArgs(["-i", "anilist:21", "-t", "tv"]).id).toBe("anilist:21");
  expect(parseArgs(["-i", "tmdb:438631", "-t", "movie"]).id).toBe("tmdb:438631");
  expect(parseArgs(["-i", "mal:34034"]).id).toBe("mal:34034");
  expect(parseArgs(["-i", "youtube:dQw4w9WgXcQ"]).id).toBe("youtube:dQw4w9WgXcQ");
  expect(parseArgs(["-i", "imdb:tt0133093", "-t", "movie"]).id).toBe("imdb:tt0133093");
});

test("--no-user-mpv-config reaches mpv as noUserConfig", () => {
  // Commander treats `--no-x` as the negation of `x`, so this option lands as
  // `userMpvConfig: false` — never `noUserMpvConfig`. Reading the wrong key made
  // the flag a permanent no-op while three docs surfaces advertised it.
  const args = parseArgs(["node", "kunai", "--no-user-mpv-config"]);
  expect(args.mpv?.noUserConfig).toBe(true);
});

test("mpv config flags are independent and default to unset", () => {
  expect(parseArgs(["node", "kunai"]).mpv?.noUserConfig).toBeUndefined();
  expect(parseArgs(["node", "kunai", "--mpv-clean"]).mpv?.clean).toBe(true);
  expect(parseArgs(["node", "kunai", "--mpv-clean"]).mpv?.noUserConfig).toBeUndefined();
});

test("--mpv-hwdec and --mpv-avsync-recovery parse as per-run playback controls", () => {
  expect(parseArgs(["--mpv-hwdec", "OFF"]).mpvHwdec).toBe("off");
  expect(parseArgs(["--mpv-hwdec", "auto"]).mpvHwdec).toBe("auto");
  expect(parseArgs(["--mpv-hwdec", "auto-safe"]).mpvHwdec).toBe("auto-safe");
  expect(parseArgs(["--mpv-hwdec", "videotoolbox"]).mpvHwdec).toBe("videotoolbox");
  expect(parseArgs(["--mpv-hwdec", "D3D11VA"]).mpvHwdec).toBe("d3d11va");
  expect(parseArgs([]).mpvHwdec).toBeUndefined();
  expect(parseArgs(["--mpv-avsync-recovery", "off"]).mpvAvsyncRecovery).toBe(false);
  expect(parseArgs(["--mpv-avsync-recovery", "on"]).mpvAvsyncRecovery).toBe(true);
  expect(parseArgs([]).mpvAvsyncRecovery).toBeUndefined();
  expect(() => parseArgs(["--mpv-hwdec", "cuda"])).toThrow(CliUsageError);
  expect(() => parseArgs(["--mpv-avsync-recovery", "maybe"])).toThrow(CliUsageError);

  const help = buildCliHelpText("test");
  expect(help).toContain("--mpv-hwdec <mode>");
  expect(help).toContain("--mpv-avsync-recovery <on|off>");
});

test("parseArgs supports -e/--episode and --season", () => {
  const anime = parseArgs(["-a", "-S", "Frieren", "-e", "5"]);
  expect(anime.episode).toBe(5);
  expect(anime.season).toBeUndefined();

  const series = parseArgs(["-S", "Dark", "--season", "2", "--episode", "3"]);
  expect(series.episode).toBe(3);
  expect(series.season).toBe(2);
});

test("parseArgs rejects malformed episode and season values", () => {
  for (const bad of ["0", "-1", "abc", "5.5", "5x"]) {
    expect(() => parseArgs(["-S", "Dune", "-e", bad])).toThrow(CliUsageError);
    expect(() => parseArgs(["-S", "Dune", "--season", bad, "-e", "1"])).toThrow(CliUsageError);
  }
});

test("parseArgs rejects --season without --episode", () => {
  // `--season 2` alone is ambiguous — S2E1 or "browse season 2"? — and silently
  // guessing is the house failure mode.
  expect(() => parseArgs(["-S", "Dark", "--season", "2"])).toThrow(/--season requires --episode/);
});

test("parseArgs validates --quality, --audio, --sub against the media vocabulary", () => {
  const args = parseArgs(["-S", "Dune", "--quality", "720p", "--audio", "en", "--sub", "fr"]);
  expect(args.quality).toBe("720p");
  expect(args.audio).toBe("en");
  expect(args.subtitle).toBe("fr");

  // `--quality 1080` forgives the missing "p".
  expect(parseArgs(["-S", "Dune", "--quality", "1080"]).quality).toBe("1080p");

  for (const bad of ["bogus", "8k", "auto"]) {
    expect(() => parseArgs(["-S", "Dune", "--quality", bad])).toThrow(CliUsageError);
  }
  expect(() => parseArgs(["-S", "Dune", "--audio", "xx"])).toThrow(/invalid --audio/);
  expect(() => parseArgs(["-S", "Dune", "--sub", "xx"])).toThrow(/invalid --sub/);
});

test("parseArgs folds --dub into audio and rejects it combined with --audio", () => {
  expect(parseArgs(["-a", "-S", "Naruto", "--dub"]).audio).toBe("dub");
  expect(() => parseArgs(["-a", "-S", "Naruto", "--dub", "--audio", "en"])).toThrow(
    /--dub and --audio are mutually exclusive/,
  );
});

test("`kunai addons` rejects an unsupported flag with exit 2 and never touches config", async () => {
  // The flag guard lives in main.ts, before runAddonsCommand loads — so this
  // drives the real entrypoint, not the parser. A flag like --dry-run used to
  // be silently dropped while `remove` went ahead.
  const root = mkdtempSync(join(tmpdir(), "kunai-addons-flag-"));
  try {
    const env = { ...process.env, ...storageRootEnv(root) };
    const { configDir, configPath, profileDir } = getKunaiPaths({ env });
    mkdirSync(configDir, { recursive: true });
    // Seeding config first makes the root nonempty: the profile gate only
    // accepts it once the fixture claims ownership.
    writeFileSync(join(profileDir!, ".kunai-profile"), "kunai-profile-v1\n");
    const seeded = JSON.stringify({
      stremioAddons: [{ url: "https://a.example.com/SECRETTOKEN/manifest.json", name: "Alpha" }],
    });
    writeFileSync(configPath, seeded);

    const mainTs = resolve(import.meta.dir, "../../src/main.ts");
    const proc = Bun.spawn(
      [process.execPath, mainTs, "addons", "remove", "1", "--dry-run", "--json"],
      {
        env,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, , status] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    expect(status).toBe(2);
    const payload = JSON.parse(stdout);
    expect(payload).toMatchObject({ schemaVersion: 1, ok: false });
    expect(payload.error).toContain("unsupported flag");
    expect(readFileSync(configPath, "utf8")).toBe(seeded);
  } finally {
    removeTempDir(root);
  }
});

test("`kunai addons enable --accept-risk` writes consent and `disable` keeps it", async () => {
  // End-to-end through the real entrypoint in a throwaway profile.
  const root = mkdtempSync(join(tmpdir(), "kunai-addons-enable-"));
  try {
    const env = { ...process.env, ...storageRootEnv(root) };
    const { configDir, configPath } = getKunaiPaths({ env });
    const seeded = JSON.stringify({
      stremioAddons: [{ url: "https://a.example.com/SECRETTOKEN/manifest.json", name: "Alpha" }],
    });
    const mainTs = resolve(import.meta.dir, "../../src/main.ts");
    const run = (...args: string[]) =>
      Bun.spawn([process.execPath, mainTs, ...args], {
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });

    const expectRefusal = async () => {
      const refused = run("addons", "enable", "--json");
      const [refusedOut, refusedStatus] = await Promise.all([
        new Response(refused.stdout).text(),
        refused.exited,
      ]);
      expect(refusedStatus).toBe(1);
      expect(JSON.parse(refusedOut)).toMatchObject({ ok: false });
    };
    // Refusal must finish even when the profile does not yet have config.json.
    await expectRefusal();
    expect(existsSync(configPath)).toBe(false);

    mkdirSync(configDir, { recursive: true });
    writeFileSync(configPath, seeded);
    await expectRefusal();
    expect(readFileSync(configPath, "utf8")).toBe(seeded);

    const enabled = run("addons", "enable", "--accept-risk", "--json");
    const [enabledOut, enabledStatus] = await Promise.all([
      new Response(enabled.stdout).text(),
      enabled.exited,
    ]);
    expect(enabledStatus).toBe(0);
    // stdout stays a single parseable object; the warning went to stderr.
    expect(JSON.parse(enabledOut)).toMatchObject({
      ok: true,
      experimentalStremioAddons: true,
    });
    const onDisk = JSON.parse(readFileSync(configPath, "utf8"));
    expect(onDisk.experimentalStremioAddons).toBe(true);
    expect(onDisk.stremioAddonsRiskAcknowledgedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
    expect(onDisk.stremioAddons).toHaveLength(1);
    expect(enabledOut).not.toContain("SECRETTOKEN");

    const disabled = run("addons", "disable", "--json");
    const [disabledOut, disabledStatus] = await Promise.all([
      new Response(disabled.stdout).text(),
      disabled.exited,
    ]);
    expect(disabledStatus).toBe(0);
    expect(JSON.parse(disabledOut)).toMatchObject({
      ok: true,
      experimentalStremioAddons: false,
    });
    const afterDisable = JSON.parse(readFileSync(configPath, "utf8"));
    expect(afterDisable.experimentalStremioAddons).toBe(false);
    // The acknowledgement and the installed list survive a disable.
    expect(afterDisable.stremioAddonsRiskAcknowledgedAt).toBe(
      onDisk.stremioAddonsRiskAcknowledgedAt,
    );
    expect(afterDisable.stremioAddons).toHaveLength(1);
  } finally {
    removeTempDir(root);
  }
});

test("--accept-risk is an unknown option outside `kunai addons`", () => {
  expect(() => parseArgs(["-S", "Dune", "--accept-risk"])).toThrow(/unknown option/);
});
