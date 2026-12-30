// Uses the page the way a person does, and says what it sees. Runs inside the page.
(async () => {
  const TITLES = [
    ["movie", "Night of the Living Dead"],
    ["series", "Breaking Bad"],
    ["anime", "One Piece"],
  ];
  const PLAY_LIMIT = 90;
  const wait = (time) => new Promise((done) => setTimeout(done, time));
  const tell = (...words) => console.log("DRIVE", ...words);
  // WebKit snapshots capture the page. The system player covers it in native
  // fullscreen, where the playback and seek checks below still run.
  const shot = async (name, index = "") => {
    if (video.webkitDisplayingFullscreen) {
      tell("native fullscreen", name, index);
      return;
    }
    tell("SHOT", name, index);
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- WebKit bridge, not a window
    await window.webkit.messageHandlers.capture.postMessage(name + index);
  };
  const find = (name) => document.querySelector(name);
  const until = async (test, seconds) => {
    for (let left = seconds * 4; left > 0; left -= 1) {
      const found = test();
      if (found) return found;
      await wait(250);
    }
    return null;
  };
  const go = (address) => {
    history.pushState(null, "", address);
    dispatchEvent(new PopStateEvent("popstate"));
  };
  const video = find("#video");
  const mark = (name) => performance.getEntriesByName(name, "mark").at(-1);
  const elapsed = (name, start) => {
    const value = mark(name)?.startTime;
    return value >= start ? Math.round(value - start) : null;
  };
  const state = () =>
    [
      `at ${video.currentTime.toFixed(1)}`,
      `ready ${video.readyState}`,
      `network ${video.networkState}`,
      video.error ? `error ${video.error.code} ${video.error.message}` : "",
      video.videoWidth + "x" + video.videoHeight,
      `"${find("#cover").innerText.replaceAll("\n", " / ")}"`,
      `"${find("#playing").innerText.replaceAll("\n", " / ").slice(0, 160)}"`,
    ].join(" ");
  for (const event of ["loadstart", "loadedmetadata", "canplay", "playing", "stalled", "error"])
    video.addEventListener(event, () => tell("video", event, state()));

  tell("agent", navigator.userAgent, "managed", "ManagedMediaSource" in window);
  // Sources that are down leave a note about their titles. Any other note means Kunai is not there.
  const home = () =>
    find("#view button.card") || find("#view .note p")?.innerText.startsWith("The popular titles");
  if (await until(() => !find("#tabs").hidden && home(), 40)) tell("STARTED");
  tell(
    "home",
    performance.now().toFixed(0),
    "ms",
    document.querySelectorAll("button.card").length,
    "titles",
  );
  await wait(1500);
  await shot("home");
  let played = 0;
  for (const [index, [kind, name]] of TITLES.entries()) {
    go("/?page=search");
    const input = await until(() => find("#view input[type=search]"), 20);
    const scope = find(`[data-scope="${kind}"]`);
    if (!input || !scope) {
      tell("RESULT", name, "missing search controls");
      break;
    }
    scope.click();
    input.value = name;
    input.form.requestSubmit();
    const matches = (node) => node?.textContent.trim().toLowerCase() === name.toLowerCase();
    const expected = kind === "movie" ? "film" : kind;
    const result = () =>
      [
        ...document.querySelectorAll(
          `#view .found:not([inert]) button.card[data-kind="${expected}"]`,
        ),
      ].find((each) => matches(each.querySelector("strong")));
    await until(() => result() || find("#view [role=alert]"), 40);
    await shot("search", index);
    // A second catalog answer can redraw the grid during capture.
    const card = result();
    if (!card) {
      tell("RESULT", name, "not found:", find("#view").innerText.slice(0, 200));
      continue;
    }
    card.click();
    const primary = await until(
      () =>
        matches(find(".details:not([inert]) .title h1")) &&
        find(".details:not([inert]) .title .go"),
      40,
    );
    if (!primary) {
      tell("RESULT", name, "title page did not open");
      break;
    }
    await shot("title", index);
    const ownsVideo = () => !find("#player").hidden && matches(find("#playing h2"));
    let beganAt;
    const started = () => {
      if (ownsVideo()) beganAt = video.currentTime;
    };
    video.addEventListener("playing", started);
    const start = performance.now();
    console.log("TAP .details:not([inert]) .title .go");
    await wait(2500);
    await shot("finding", index);
    let last = "";
    const done = await until(() => {
      const seen = find("#cover").innerText + find("#playing").innerText;
      if (seen !== last) tell("sees", state());
      last = seen;
      if (find("#player [role=alert]")) return "refused";
      return ownsVideo() &&
        beganAt !== undefined &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        !video.paused &&
        !video.seeking &&
        video.currentTime - beganAt >= 3
        ? "played"
        : null;
    }, PLAY_LIMIT);
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    video.removeEventListener("playing", started);
    if (done === "played") {
      const listed = kind === "movie" || (await until(() => find("#episodes .episode-play"), 40));
      if (listed) played += 1;
      else tell("RESULT", name, "plays but lists no episodes");
      tell(
        "RESULT",
        name,
        "plays after",
        seconds,
        "s",
        state(),
        `${video.videoWidth}x${video.videoHeight}`,
      );
      const from = mark("play-tap")?.startTime ?? start;
      const source = mark("source-ready");
      tell(
        "timings ms",
        JSON.stringify({
          ...(source?.startTime >= from ? source.detail : {}),
          sourceReady: elapsed("source-ready", from),
          metadata: elapsed("media-metadata", from),
          firstPicture: elapsed("first-picture", from),
        }),
      );
      await shot("playing", index);
      await wait(800);
      const choices = [...document.querySelectorAll("#player select")];
      tell(
        "choices",
        choices.map((each) => each.selectedOptions[0]?.text).join(", "),
        document.querySelectorAll("#episodes .episode-play").length,
        "episodes",
      );
      find("#episodes .episode-play")?.scrollIntoView({ block: "center" });
      await wait(300);
      await shot("below", index);
      await wait(800);
      const before = performance.now();
      video.currentTime = 600;
      const jumped = await until(
        () =>
          ownsVideo() &&
          !video.seeking &&
          !video.paused &&
          video.readyState >= 2 &&
          video.currentTime > 603 &&
          video.currentTime < 620,
        40,
      );
      tell("seek picture ms", elapsed("seek-picture", before));
      tell("jump", Boolean(jumped), ((performance.now() - before) / 1000).toFixed(1), "s", state());
    } else {
      tell("RESULT", name, done ? "refused after" : "nothing after", seconds, "s", state());
      await shot("failed", index);
      await wait(800);
    }
    // Native fullscreen, the player and the title have separate lifetimes.
    if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen?.();
    if (!find("#player").hidden) {
      find('#player [aria-label="Close player"]')?.click();
      if (!(await until(() => find("#player").hidden, 10))) {
        tell("player did not close", name);
        break;
      }
    }
    find('.details [aria-label="Close Title"]')?.click();
    if (!(await until(() => !find(".details") && !find("#view").inert, 10))) {
      tell("title did not close", name);
      break;
    }
  }
  for (const [name, address] of [
    ["list", "/?page=list"],
    ["settings", "/?page=settings"],
  ]) {
    go(address);
    await wait(2500);
    await shot(name);
    await wait(800);
  }
  tell("FINISHED", played, "of", TITLES.length);
})().catch((error) => console.error("DRIVE FAILED", String(error)));
// The value the app gets back from running this file.
// oxlint-disable-next-line no-unused-expressions
0;
