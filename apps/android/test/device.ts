#!/usr/bin/env bun
// Installs the app on the connected phone or emulator and uses it the way a
// person would. Needs a --debug build, adb, and exactly one device.
//
//   bun run test/device.ts <app.apk> [--live "Night of the Living Dead"]
//
// --live also searches, plays and seeks a real title, so it needs a source that
// answers today. Pictures of each step go to dist/device.

import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { $ } from "bun";

const APP = "in.kitsunekode.kunai";
const DEVTOOLS_PORT = 9444;
const PAGE_ANSWER_MS = 20_000;
const PICTURES = join(import.meta.dirname, "../dist/device");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { live: { type: "string" } },
});
const apk = resolve(positionals[0] ?? "");

/** One adb command. It is given up after half a minute, because adb waits forever for a phone that is gone. */
async function adb(...command: string[]): Promise<Response> {
  const ran = Bun.spawn(["adb", ...command], { stdout: "pipe", stderr: "ignore", timeout: 30_000 });
  const said = await new Response(ran.stdout).arrayBuffer();
  await ran.exited;
  return new Response(said);
}

const shell = async (...command: string[]) => (await adb("shell", ...command)).text();

/** What is on the screen now, kept as a file. */
async function takePicture(name: string): Promise<void> {
  await Bun.write(join(PICTURES, name), await adb("exec-out", "screencap", "-p"));
}

async function until<T>(what: string, look: () => Promise<T | false>, seconds = 60): Promise<T> {
  const end = Date.now() + seconds * 1000;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const found = await look();
      if (found !== false) return found;
    } catch (error) {
      last = error;
    }
    await Bun.sleep(500);
  }
  throw new Error(`Not within ${seconds} seconds: ${what}`, { cause: last });
}

/** Runs one line inside the app's page and says whether it came out as true. */
const page = async (expression: string) => (await valueOf(expression)) === true;

async function valueOf(expression: string): Promise<string | boolean | undefined> {
  const pid = (await shell("pidof", APP)).trim();
  await adb("forward", `tcp:${DEVTOOLS_PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  const list = await fetch(`http://127.0.0.1:${DEVTOOLS_PORT}/json`, {
    signal: AbortSignal.timeout(PAGE_ANSWER_MS),
  });
  // SAFETY: Chromium's own list of open pages.
  const pages = (await list.json()) as { webSocketDebuggerUrl: string; url: string }[];
  const open = pages.find(({ url }) => url.startsWith("http://127.0.0.1:"));
  if (!open) throw new Error("Kunai's page is not open");
  const socket = new WebSocket(open.webSocketDebuggerUrl);
  try {
    return await new Promise((done, failed) => {
      setTimeout(() => failed(new Error("The page did not answer")), PAGE_ANSWER_MS).unref();
      socket.addEventListener("error", () => failed(new Error("The page closed the connection")));
      socket.addEventListener("open", () =>
        socket.send(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: { expression, awaitPromise: true, returnByValue: true, userGesture: true },
          }),
        ),
      );
      socket.addEventListener("message", ({ data }) => {
        const { result } = JSON.parse(String(data));
        if (result?.exceptionDetails) failed(new Error(result.exceptionDetails.text));
        else done(result?.result?.value);
      });
    });
  } finally {
    socket.close();
  }
}

const PICKED_TEXT = [
  "-a android.intent.action.PROCESS_TEXT",
  "-t text/plain",
  "--es android.intent.extra.PROCESS_TEXT",
];

const isTrue = (expression: string) => () => page(expression);
// The player keeps its own "covered" class while Android toggles picture-in-picture.
const smallWindow = 'document.documentElement.classList.contains("small-window")';

let steps = 0;
async function step<T>(name: string, act: () => Promise<T>): Promise<void> {
  const began = Date.now();
  await act();
  steps += 1;
  const file = `${steps}-${name.toLowerCase().replaceAll(/[^a-z]+/g, "-")}.png`;
  await takePicture(file);
  console.log(`ok  ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`);
}

/** What the page would say about a film that is on. */
const playing = (paused: boolean) =>
  `KunaiApp.playing(${JSON.stringify(
    JSON.stringify({
      title: "Night of the Living Dead",
      detail: "1968",
      paused,
      position: 61,
      duration: 5760,
      width: 1920,
      height: 1080,
    }),
  )}) ?? true`;

/** What Android's own reader sees on the screen. */
async function screen(): Promise<string> {
  await shell("uiautomator", "dump", "/sdcard/kunai.xml");
  return shell("cat", "/sdcard/kunai.xml");
}

const openApp = (...extra: string[]) =>
  shell("am", "start", "-W", "-n", `${APP}/.MainActivity`, ...extra);

async function run(): Promise<void> {
  await mkdir(PICTURES, { recursive: true });
  await $`adb install -r ${apk}`.quiet();
  await shell("am", "force-stop", APP);

  await step("Opens to a page that is already connected", async () => {
    await openApp();
    // The tabs are in the page from the start, and hidden while it asks to be connected.
    await until(
      "the home page",
      isTrue(
        `!document.querySelector("#tabs").hidden && !!document.querySelector("#view button.card, #view .note")`,
      ),
      90,
    );
    await until(
      "the words over the page to go",
      async () => !(await screen()).includes("Starting"),
    );
  });
  await step("Stays inside its own address and keeps the secret out of it", () =>
    until("a clean address", isTrue(`location.hostname === "127.0.0.1" && location.hash === ""`)),
  );
  await step("The search shortcut puts the cursor in the box", async () => {
    await openApp("-a", `${APP}.SEARCH`);
    await until("the cursor", isTrue(`document.activeElement?.type === "search"`));
  });
  await step("Text picked in another app is searched, twice in a row", async () => {
    for (const words of ["Nosferatu", "Nosferatu"]) {
      await page("window.before = true");
      await openApp(...PICKED_TEXT, words);
      await until(
        "a new search",
        isTrue(`!window.before && new URLSearchParams(location.search).get("q") === "${words}"`),
      );
    }
  });
  await step("A film gets controls outside the app", async () => {
    await page(playing(false));
    await until("the media controls", async () => {
      const [session, notice] = await Promise.all([
        shell("dumpsys", "media_session"),
        shell("dumpsys", "notification", "--noredact"),
      ]);
      return session.includes("Night of the Living Dead") && notice.includes(`pkg=${APP}`);
    });
  });
  await step("Leaving the app keeps the film in a small window", async () => {
    await shell("input", "keyevent", "KEYCODE_HOME");
    await until("the small window", async () =>
      /windowingMode=pinned/i.test(await shell("dumpsys", "activity", "activities")),
    );
    await until("the small layout", isTrue(smallWindow));
  });
  await step("Coming back closes the small window and Kunai is still on", async () => {
    await openApp();
    await until("the whole page", isTrue(`!${smallWindow}`));
  });
  await step("Closing the film takes the controls away", async () => {
    await page("KunaiApp.closed() ?? true");
    await until(
      "no controls",
      async () => !(await shell("dumpsys", "media_session")).includes("Night of the Living Dead"),
    );
  });
  if (values.live) await playSomething(values.live);
  await step("When Kunai ends, the app says so and can start it again", async () => {
    await shell("run-as", APP, "pkill", "-f", "libkunai.so");
    const words = await until("the message", async () => {
      const seen = await screen();
      return seen.includes("Start again") && seen;
    });
    if (/Ctrl\+C|kunai serve/.test(words)) throw new Error("The app shows words for a terminal");
  });
  const memory = await shell("dumpsys", "meminfo", APP);
  console.log(/TOTAL PSS:.*/.exec(memory)?.[0] ?? "");
}

/** Notes what the page is offered and why the video refused it, for the log of a failed run. */
const NOTE_TRIES = `(() => {
  const video = document.getElementById("video");
  const ask = window.fetch;
  window.tries = [{ hls: video.canPlayType("application/vnd.apple.mpegurl"), browser: navigator.userAgent }];
  window.fetch = async (...request) => {
    const answer = await ask(...request);
    if (String(request[0]).startsWith("/api/play")) {
      const said = await answer.clone().json().catch(() => ({}));
      window.tries.push({ status: answer.status, kind: said.kind, source: said.source, error: said.error });
    }
    return answer;
  };
  // Capture errors before the player unloads the failed stream. Never print signed URLs.
  for (const change of ["error", "loadedmetadata", "playing", "resize", "stalled"])
    video.addEventListener(change, () =>
      window.tries.push({ change, code: video.error?.code, wide: video.videoWidth,
        managed: video.currentSrc.startsWith("blob:") }),
      { capture: true },
    );
  return true;
})()`;

async function playSomething(title: string): Promise<void> {
  await step(`Plays ${title}`, async () => {
    // The previous search can still be visible during navigation, and loading
    // placeholders also match .grid .card. Only click a real result on the new page.
    await page(`window.before = true; location.assign("/?q=${encodeURIComponent(title)}") ?? true`);
    await until(
      "a matching search result",
      isTrue(`(() => {
        if (window.before) return false;
        const query = new URLSearchParams(location.search).get("q")?.trim().toLowerCase();
        if (!query) return false;
        const card = [...document.querySelectorAll("#view .found button.card")].find(
          (node) => node.querySelector("strong")?.textContent.trim().toLowerCase() === query
        );
        card?.click();
        return !!card;
      })()`),
    );
    await until("its page", isTrue(`!!document.querySelector(".title .go")`));
    await page(NOTE_TRIES);
    await page(`document.querySelector(".title .go").click() ?? true`);
    const moves = `(() => {
      const video = document.getElementById("video");
      return video.videoWidth > 0 && video.videoHeight > 0 && video.currentTime > 3;
    })()`;
    try {
      await until(
        "a picture or a reason",
        isTrue(`${moves} || !!document.querySelector(".bad")`),
        120,
      );
      if (!(await page(moves))) throw new Error("The page gave up");
    } finally {
      console.log(await valueOf(`window.tries.map((tried) => JSON.stringify(tried)).join("\\n")`));
    }
  });
  await step("The film goes on in a small window", async () => {
    await page(`(window.left = document.getElementById("video").currentTime) >= 0`);
    await shell("input", "keyevent", "KEYCODE_HOME");
    await until(
      "a picture that moves outside the app",
      isTrue(`${smallWindow} && document.getElementById("video").currentTime > window.left + 3`),
    );
  });
  await openApp();
  await until("the whole page", isTrue(`!${smallWindow}`));
  await page("history.back() ?? true");
}

await run().catch(async (error: unknown) => {
  const there = (await (await adb("get-state")).text()).trim() === "device";
  console.error(there ? error : `The phone or emulator stopped answering. ${String(error)}`);
  if (there) {
    await takePicture("failed.png");
    console.error(await (await adb("logcat", "-d", "-t", "400")).text());
  }
  process.exit(1);
});
