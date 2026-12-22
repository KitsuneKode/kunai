import { expect, test } from "bun:test";

import {
  SetupShell,
  type SetupFlowResult,
  type SetupInitialState,
  type SetupPrefs,
} from "@/app-shell/setup-shell";
import { emptyMpvHardwareAccelProbe } from "@/infra/player/mpv-hwaccel-probe";
import type { CapabilitySnapshot } from "@/ui";
import { Box } from "ink";
import React from "react";

import { render, stripAnsi } from "../../harness/render-capture";
import { UNSET_PAYLOAD_FIXTURE } from "../../support/analytics-fixtures";

// The capture harness cannot deliver a lone escape byte in a form Ink's
// useInput resolves (see #227's own verification notes), so these drive `q`,
// which now routes through the identical requestAbort path as esc.

const READY: CapabilitySnapshot = {
  mpv: true,
  mpvRequired: true,
  vlc: true,
  vlcRequired: false,
  ffprobe: true,
  ytDlp: true,
  curl: { present: true, impersonates: true, profile: "chrome150" },
  image: {
    terminal: "unknown",
    protocol: "none",
    renderer: "none",
    available: false,
    reason: "test fixture",
  },
  mpvHardwareAccel: emptyMpvHardwareAccelProbe("not-probed"),
  issues: [],
};

const BASE_INITIAL: SetupInitialState = {
  mode: "series",
  languageProfiles: {
    series: { audio: "original", subtitle: "en" },
    movie: { audio: "original", subtitle: "en" },
    anime: { audio: "original", subtitle: "en" },
    youtube: { audio: "original", subtitle: "en" },
  },
  autoNext: true,
  skipIntro: true,
  skipCredits: true,
  downloadsEnabled: true,
  downloadQuality: "1080p",
  anilistSync: false,
  tmdbSync: false,
  presenceDiscord: false,
};

function start(initialOverrides: Partial<SetupInitialState> = {}) {
  const results: { result: SetupFlowResult; prefs: SetupPrefs; answeredScreens: number }[] = [];
  const handle = render(
    <SetupShell
      analyticsPayload={UNSET_PAYLOAD_FIXTURE}
      snapshot={READY}
      finish={(result, prefs, answeredScreens) => results.push({ result, prefs, answeredScreens })}
      initial={{ ...BASE_INITIAL, ...initialOverrides }}
    />,
    { columns: 100, rows: 44 },
  );
  return { handle, results };
}

test("leaving from the first screen costs nothing — no confirm (#230)", () => {
  const { handle, results } = start();
  try {
    handle.stdin.enqueue("q");
    expect(results).toHaveLength(1);
    expect(results[0]?.result).toBe("aborted");
    expect(results[0]?.answeredScreens).toBe(0);
  } finally {
    handle.unmount();
  }
});

test("first abort prompt on analytics step at 80x24 keeps title and both choices visible", () => {
  const results: { result: SetupFlowResult; prefs: SetupPrefs; answeredScreens: number }[] = [];
  const handle = render(
    <Box paddingX={1} width={80} height={24} flexDirection="column">
      <SetupShell
        analyticsPayload={UNSET_PAYLOAD_FIXTURE}
        snapshot={READY}
        flow="quick"
        finish={(result, prefs, answeredScreens) =>
          results.push({ result, prefs, answeredScreens })
        }
      />
    </Box>,
    { columns: 80, rows: 24 },
  );
  try {
    handle.stdin.enqueue("\r"); // start -> analytics
    handle.stdin.enqueue("q"); // first abort press
    const frame = stripAnsi(handle.lastFrame());
    expect(frame).toContain("Share anonymous usage with Kunai?");
    expect(frame).toContain("Share anonymous usage");
    expect(frame).toContain("Don't share");
    expect(frame).toContain("Press esc again to quit without saving");
    expect(results).toHaveLength(0);
  } finally {
    handle.unmount();
  }
});

test("past screen one, leaving asks once; another key stands down; quit re-arms (#230)", () => {
  const { handle, results } = start();
  try {
    handle.stdin.enqueue("\r"); // deps -> mode
    handle.stdin.enqueue("q");
    expect(handle.lastFrame()).toContain("Press esc again to quit");
    expect(results).toHaveLength(0);

    // Any other key stands the banner down and is consumed — it must not also
    // act, or the confirm would be a coin flip over what the stray key did.
    handle.stdin.enqueue("\r");
    expect(handle.lastFrame()).not.toContain("Press esc again to quit");
    expect(results).toHaveLength(0);

    // Leaving is still leaving: a fresh attempt asks again, predictably.
    handle.stdin.enqueue("q");
    expect(handle.lastFrame()).toContain("Press esc again to quit");
    handle.stdin.enqueue("q");
    expect(results).toHaveLength(1);
    expect(results[0]?.result).toBe("aborted");
    expect(results[0]?.answeredScreens).toBe(1);
  } finally {
    handle.unmount();
  }
});

test("[s] applies the screen's recommendation, not wherever the cursor sits (#231)", () => {
  const { handle, results } = start();
  try {
    handle.stdin.enqueue("\r"); // -> mode
    handle.stdin.enqueue("\x1b[B"); // down
    handle.stdin.enqueue("\x1b[B"); // down -> YouTube selected
    expect(handle.lastFrame()).toContain("YouTube");

    handle.stdin.enqueue("s"); // "use recommended" -> back to series, advance
    expect(handle.lastFrame()).toContain("Language");

    handle.stdin.enqueue("S"); // accept the rest and review
    expect(results).toHaveLength(0);
    expect(handle.lastFrame()).toContain("You're all set");
    handle.stdin.enqueue("\r");
    expect(results).toHaveLength(1);
    expect(results[0]?.result).toBe("defaults");
    expect(results[0]?.prefs.mode).toBe("series");
  } finally {
    handle.unmount();
  }
});

test("every pre-consent screen exposes the safe remaining-defaults shortcut", () => {
  const { handle } = start();
  try {
    handle.stdin.enqueue("\r"); // -> mode
    expect(handle.lastFrame()).toContain("[S]");
    expect(handle.lastFrame()).toContain("finish defaults");

    handle.stdin.enqueue("\r"); // -> language
    expect(handle.lastFrame()).toContain("[S]");
    expect(handle.lastFrame()).toContain("finish defaults");
  } finally {
    handle.unmount();
  }
});

test("[s] never flips a hydrated-on standing decision off (#231, with #228)", () => {
  const { handle, results } = start({ anilistSync: true });
  try {
    // Walk to the library screen by confirming everything before it.
    handle.stdin.enqueue("\r"); // -> mode
    handle.stdin.enqueue("\r"); // -> language
    handle.stdin.enqueue("\r"); // -> library (playback toggles merged in)
    expect(handle.lastFrame()).toContain("Playback, downloads & accounts");
    expect(handle.lastFrame()).toContain("AniList");

    handle.stdin.enqueue("s"); // recommended = what the user already has
    handle.stdin.enqueue("\x1b[B"); // analytics: nothing is pre-selected; choose share
    handle.stdin.enqueue("\r"); // analytics confirm
    handle.stdin.enqueue("\r"); // done

    expect(results).toHaveLength(1);
    expect(results[0]?.prefs.connectAniList).toBe(true);
    expect(results[0]?.result).toBe("completed");
  } finally {
    handle.unmount();
  }
});

test("the focused language column names its choice's detail (#233)", () => {
  const { handle } = start();
  try {
    handle.stdin.enqueue("\r"); // -> mode
    handle.stdin.enqueue("\r"); // -> language
    // Audio column focused by default; its highlighted option is Original.
    // The detail wraps at this width, so assert a wrap-safe substring.
    expect(handle.lastFrame()).toContain("❯ Audio");
    expect(handle.lastFrame()).toContain("the title was made");
  } finally {
    handle.unmount();
  }
});

test("language profile hotkeys edit one media lane without rewriting the others", () => {
  const { handle, results } = start({
    languageProfiles: {
      series: { audio: "original", subtitle: "en" },
      movie: { audio: "en", subtitle: "es" },
      anime: { audio: "ja", subtitle: "none" },
      // `dub`/`interactive` — the assertion below reads their labels. Seeding a
      // value outside the option catalogs would instead exercise the raw-value
      // fallback and prove nothing about lane isolation.
      youtube: { audio: "dub", subtitle: "interactive" },
    },
  });
  try {
    handle.stdin.enqueue("\r"); // -> mode
    handle.stdin.enqueue("\r"); // -> language
    expect(stripAnsi(handle.lastFrame())).toContain("▌ Shows");

    handle.stdin.enqueue("\x1b[B"); // Shows audio: Original -> English
    handle.stdin.enqueue("\t"); // Shows -> Movies
    handle.stdin.enqueue("\t"); // Movies -> Anime
    handle.stdin.enqueue("\x1b[C"); // focus subtitles
    handle.stdin.enqueue("\x1b[B"); // None -> Hindi

    expect(stripAnsi(handle.lastFrame())).toContain("▌ Anime");
    handle.stdin.enqueue(["\r", "\r"]); // library -> analytics
    handle.stdin.enqueue("s");
    handle.stdin.enqueue("\r");
    expect(results[0]?.prefs.languageProfiles).toEqual({
      series: { audio: "en", subtitle: "en" },
      anime: { audio: "ja", subtitle: "hi" },
      movie: { audio: "en", subtitle: "es" },
      youtube: { audio: "dub", subtitle: "interactive" },
    });
  } finally {
    handle.unmount();
  }
});

test("the done screen reports every media language profile", () => {
  const { handle } = start();
  try {
    handle.stdin.enqueue("\r"); // -> mode
    handle.stdin.enqueue("\r"); // -> language
    handle.stdin.enqueue("\r"); // -> library
    handle.stdin.enqueue("\r"); // -> analytics
    handle.stdin.enqueue("s"); // keep analytics off -> done

    const frame = handle.lastFrame();
    expect(frame).toContain("Shows language");
    expect(frame).toContain("Movies language");
    expect(frame).toContain("Anime language");
    expect(frame).toContain("YouTube language");
  } finally {
    handle.unmount();
  }
});

test("accept-all on a fresh install asks for no account and no presence (#232)", () => {
  // The mirror of the analytics rule, for the other outward-facing controls:
  // `S` takes the recommendation, and for a standing decision nobody has made
  // yet the recommendation is "leave it alone".
  const { handle, results } = start({ anilistSync: false, tmdbSync: false });
  try {
    handle.stdin.enqueue("S");
    expect(results).toHaveLength(0);
    expect(handle.lastFrame()).toContain("You're all set");
    handle.stdin.enqueue("\r");
    expect(results).toHaveLength(1);
    expect(results[0]?.result).toBe("defaults");
    expect(results[0]?.prefs.connectAniList).toBe(false);
    expect(results[0]?.prefs.connectTmdb).toBe(false);
    expect(results[0]?.prefs.presenceDiscord).toBe(false);
  } finally {
    handle.unmount();
  }
});
