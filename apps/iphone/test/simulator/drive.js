// Uses the page the way a person does, and says what it sees. Runs inside the page.
(async () => {
  const TITLES = [
    ["screen", "Night of the Living Dead"],
    ["screen", "Breaking Bad"],
    ["anime", "One Piece"],
  ];
  const PLAY_LIMIT = 90;
  const wait = (time) => new Promise((done) => setTimeout(done, time));
  const tell = (...words) => console.log("DRIVE", ...words);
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
      (video.currentSrc || video.src || "no address").slice(0, 60),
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
  tell("SHOT home");
  await wait(1500);
  let played = 0;
  for (const [index, [kind, name]] of TITLES.entries()) {
    go("/?page=search");
    const input = await until(() => find("input[type=search]"), 20);
    if (!input) {
      tell("no search box", find("#view").innerText.slice(0, 200));
      break;
    }
    input.value = name;
    input.form.requestSubmit();
    await wait(300);
    // Films and anime are listed together, so the kind on the card says which one is meant.
    // The last search stays on screen while this one loads, so the name must match too.
    const card = await until(
      () =>
        [...document.querySelectorAll("#view .found .card")].find(
          (each) =>
            each.innerText.includes("Anime") === (kind === "anime") &&
            each.querySelector("strong")?.textContent.trim() === name,
        ),
      40,
    );
    tell("SHOT search", index);
    await wait(800);
    if (!card) {
      tell("RESULT", name, "not found:", find("#view").innerText.slice(0, 200));
      continue;
    }
    card.click();
    await until(() => find(".title .go"), 40);
    tell("SHOT title", index);
    await wait(800);
    const start = performance.now();
    console.log("TAP .title .go");
    await wait(2500);
    tell("SHOT finding", index);
    let last = "";
    const done = await until(() => {
      const seen = find("#cover").innerText + find("#playing").innerText;
      if (seen !== last) tell("sees", state());
      last = seen;
      // A picture left over from the title before does not count.
      const right = find("#playing").innerText.includes(name);
      return (right && video.currentTime > 3) || find("#player [role=alert]");
    }, PLAY_LIMIT);
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    if (find("#playing").innerText.includes(name) && video.currentTime > 3) {
      const film = !/S\d+ E\d+/.test(find("#playing").innerText);
      const listed = film || (await until(() => find("#episodes .episode-play"), 40));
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
      tell("SHOT playing", index);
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
      tell("SHOT below", index);
      await wait(800);
      const before = performance.now();
      video.currentTime = 600;
      await until(() => video.currentTime > 603, 40);
      tell("seek picture ms", elapsed("seek-picture", before));
      tell(
        "jump",
        video.currentTime > 603,
        ((performance.now() - before) / 1000).toFixed(1),
        "s",
        state(),
      );
    } else {
      tell("RESULT", name, done ? "refused after" : "nothing after", seconds, "s", state());
      tell("SHOT failed", index);
      await wait(800);
    }
    history.back();
    await wait(2500);
  }
  for (const [name, address] of [
    ["list", "/?page=list"],
    ["settings", "/?page=settings"],
  ]) {
    go(address);
    await wait(2500);
    tell("SHOT", name);
    await wait(800);
  }
  tell("SHOT end");
  await wait(1500);
  tell("FINISHED", played, "of", TITLES.length);
})();
// The value the app gets back from running this file.
// oxlint-disable-next-line no-unused-expressions
0;
