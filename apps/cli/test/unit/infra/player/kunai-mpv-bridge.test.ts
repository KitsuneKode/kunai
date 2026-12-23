import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const BRIDGE_PATH = join(import.meta.dir, "../../../../assets/mpv/kunai-bridge.lua");

describe("kunai mpv bridge resume prompt", () => {
  test("resume prompt offers resume (Enter / click) and start over (Esc / right-click)", () => {
    const source = readFileSync(BRIDGE_PATH, "utf8");

    expect(source).toContain("Resume at ");
    expect(source).toContain("Enter  resume now        Esc  start over");

    // Alt+R still resumes (kept for parity with the in-app shortcut)…
    expect(source).toContain('mp.add_forced_key_binding("Alt+r", "kunai-resume-alt-r"');
    // …plus the mouse + Esc affordances, scoped to the prompt.
    expect(source).toContain('mp.add_forced_key_binding("MBTN_MID", "kunai-resume-mbtn-mid"');
    expect(source).toContain('mp.add_forced_key_binding("MBTN_LEFT", "kunai-resume-mbtn-left"');
    expect(source).toContain('mp.add_forced_key_binding("ESC", "kunai-resume-esc"');
  });
});

describe("kunai mpv bridge key list", () => {
  test("? lists only keys that do something in the player", () => {
    const source = readFileSync(BRIDGE_PATH, "utf8");
    const rows = source.slice(source.indexOf("local function help_rows"));
    const listed = [...rows.matchAll(/^\s+add\("([^"]+)"/gmu)].flatMap(([, keys]) =>
      (keys ?? "").split(/\s+/u),
    );
    expect(listed).toContain("b");
    // mpv's own keys, which the bridge leaves alone.
    const mpvOwn = new Set(["space", "v", "j", "q"]);
    for (const key of listed) {
      if (mpvOwn.has(key)) continue;
      const bound = source.includes(`key_binding("${key}"`) || source.includes(`{ "${key}", "`);
      expect(bound, key).toBe(true);
    }
    expect(source).toContain('mp.add_forced_key_binding("?", "kunai-help"');
    expect(source).toContain('mp.register_event("end-file", close_help)');
  });
});

describe("kunai mpv bridge episode navigation", () => {
  test("keeps manual next and previous snappy instead of delaying with countdown timers", () => {
    const source = readFileSync(BRIDGE_PATH, "utf8");

    expect(source).not.toContain('Loading " .. noun .. " episode in');
    expect(source).not.toContain("mp.add_timeout(1, function()");
    expect(source).toContain("if not navigation_allowed(action) then");
    expect(source).toContain('mp.commandv("stop")');
  });

  test("sets the loading overlay before stopping mpv for manual navigation", () => {
    const source = readFileSync(BRIDGE_PATH, "utf8");
    const transitionStart = source.indexOf("local function start_episode_transition(action)");
    const transitionEnd = source.indexOf("local function do_next()", transitionStart);
    const transitionSource = source.slice(transitionStart, transitionEnd);

    expect(transitionSource).toContain("if not navigation_allowed(action) then");
    expect(transitionSource.indexOf('mp.set_property("user-data/kunai-loading"')).toBeGreaterThan(
      transitionSource.indexOf("if not navigation_allowed(action) then"),
    );
    expect(transitionSource.indexOf('mp.set_property("user-data/kunai-loading"')).toBeLessThan(
      transitionSource.indexOf('mp.commandv("stop")'),
    );
    expect(transitionSource.indexOf("signal(action)")).toBeLessThan(
      transitionSource.indexOf('mp.commandv("stop")'),
    );
  });

  test("clears transient loading and resume bridge state on file-loaded", () => {
    const source = readFileSync(BRIDGE_PATH, "utf8");
    const eventStart = source.indexOf('mp.register_event("file-loaded"');
    const eventEnd = source.indexOf("end)", eventStart);
    const fileLoadedSource = source.slice(eventStart, eventEnd);

    expect(fileLoadedSource).toContain('mp.set_property("user-data/kunai-loading", "")');
    expect(fileLoadedSource).toContain('mp.set_property("user-data/kunai-resume-at", 0)');
    expect(fileLoadedSource).toContain('mp.set_property("user-data/kunai-resume-choice", "")');
  });
});

describe("kunai mpv bridge server and audio cycling", () => {
  test("provides in-player cycling for servers and audio with fallback to terminal selection", () => {
    const source = readFileSync(BRIDGE_PATH, "utf8");

    // In-player server cycling bindings
    expect(source).toContain('mp.add_forced_key_binding("c", "kunai-cycle-source"');
    expect(source).toContain('mp.add_forced_key_binding("C", "kunai-cycle-source-shift"');

    // Source picker on o, as in the terminal (s is reload subtitles there).
    expect(source).toContain('mp.add_forced_key_binding("o", "kunai-source"');

    // Audio cycling on A (a is autoplay and d diagnostics in ? help).
    expect(source).toContain('mp.add_forced_key_binding("A", "kunai-cycle-audio"');

    // Logic checks
    expect(source).toContain('signal("cycle-source")');
    expect(source).toContain('signal("cycle-audio")');
    expect(source).toContain('signal("source")');
    expect(source).toContain("has_multiple_internal_audio_tracks");
  });
});

describe("kunai mpv bridge media keys", () => {
  test("hardware NEXT/PREV keys drive episode next/previous, not mpv's playlist", () => {
    const source = readFileSync(BRIDGE_PATH, "utf8");
    expect(source).toContain(
      'mp.add_forced_key_binding("NEXT", "kunai-next-media", do_next, { repeatable = false })',
    );
    expect(source).toContain(
      'mp.add_forced_key_binding("PREV", "kunai-prev-media", do_previous, { repeatable = false })',
    );
  });
});
