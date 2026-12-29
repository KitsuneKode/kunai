/**
 * The page of one title.
 *
 * @import { PhoneCard, PhonePerson, PhoneTitle } from "../phone-types"
 */

import { factsOf, KINDS, wideArtwork } from "./cards.js";
import { downloadsSupported, queueDownload } from "./downloads.js";
import { episodeList } from "./episodes.js";
import { dismiss, focusLayer, sheet } from "./layers.js";
import { clock, code, flips, guardTap, h, icon, message, picture } from "./parts.js";
import { drawing } from "./places.js";
import { start } from "./player.js";
import { problem, showSlowWords, titleBones } from "./states.js";
import { art, ask, askKnown, cards, openOutside, similarCards, summaries } from "./talk.js";

/** Long enough to tell reading a title from passing by. */
const STAYS_MS = 400;

/**
 * @param {HTMLElement} view
 * @param {string} key
 * @param {AbortSignal} signal
 */
export async function showTitle(view, key, signal) {
  const card = cards.get(key);
  const cachedWide = art.get(key) ?? card?.backdrop;
  const top = h(
    "div",
    { class: cachedWide ? "backdrop" : "backdrop no-wide" },
    ...(cachedWide
      ? [picture(cachedWide, true)]
      : card
        ? wideArtwork(card, true)
        : [
            h(
              "span",
              { class: "art-fallback", "aria-hidden": "true" },
              h("span", { class: "art-kind" }, "Kunai"),
            ),
          ]),
  );

  // Sync the sticky sheet header title and show it cleanly once the heading scrolls out of view.
  const sheetRoot = view.closest(".sheet");
  const panel = view.closest(".panel");
  const headerTitle = sheetRoot?.querySelector(".handle h2");
  if (headerTitle && card) headerTitle.textContent = card.title;
  if (
    panel instanceof HTMLElement &&
    sheetRoot instanceof HTMLElement &&
    !panel.dataset.headerSync
  ) {
    panel.dataset.headerSync = "1";
    // The header is clear over the art and turns solid before any words reach it.
    const syncHeader = () => {
      const header = panel.querySelector(".handle");
      const hero = view.querySelector(".backdrop");
      const clear =
        (hero instanceof HTMLElement ? hero.offsetHeight : 0) -
        (header instanceof HTMLElement ? header.offsetHeight : 0);
      sheetRoot.classList.toggle("scrolled", panel.scrollTop > Math.max(0, clear));
    };
    panel.addEventListener("scroll", syncHeader, { passive: true, signal });
    syncHeader();
  }

  const rest = h("div", {}, titleBones());
  const stopSlow = showSlowWords(rest, "Still loading…", signal);
  // What the card already knows is drawn at once, including Play / Resume.
  const quickLabel = card
    ? card.episode
      ? (card.progress ? "Resume " : "Play ") + code(card.episode)
      : card.progress
        ? "Resume"
        : "Play"
    : "Play";
  view.replaceChildren(
    top,
    ...(card
      ? [
          h(
            "div",
            { class: "title" },
            h("h1", {}, card.title),
            h("p", { class: "small dim" }, ...factsOf(card)),
            h(
              "div",
              { class: "title-controls" },
              h(
                "button",
                {
                  class: "go",
                  type: "button",
                  click: () => {
                    if (!guardTap(`play:${key}`)) return;
                    void start(
                      key,
                      card.episode ??
                        (card.kind === "film" ? undefined : { season: 1, episode: 1 }),
                    );
                  },
                },
                icon("play"),
                quickLabel,
              ),
            ),
          ),
        ]
      : []),
    rest,
  );

  document.title = `${card?.title ?? "Title"} | Kunai`;
  try {
    /** @type {PhoneTitle} */
    const title = await askKnown(`/api/title?${new URLSearchParams({ key })}`, signal);
    stopSlow();
    if (signal.aborted) return;
    if (headerTitle) headerTitle.textContent = title.card.title;
    draw(view, key, title, top, signal);
  } catch (error) {
    stopSlow();
    if (!signal.aborted)
      rest.replaceChildren(problem(message(error), () => void showTitle(view, key, signal)));
  }
}

/**
 * A button in the More sheet that flips immediately and reverts if Kunai refuses.
 *
 * @param {boolean} on
 * @param {[string, string]} words Off, on.
 * @param {(on: boolean) => Promise<unknown>} change
 */
function sheetToggle(on, words, change) {
  const button = h("button", { class: "quiet", type: "button" });
  return flips(
    button,
    on,
    (now) => {
      button.setAttribute("aria-pressed", String(now));
      button.replaceChildren(icon(now ? "done" : "add"), words[now ? 1 : 0]);
    },
    change,
  );
}

/** @param {PhonePerson} person */
const face = ({ name, role, photo }) =>
  h(
    "div",
    { class: "face" },
    h("span", { class: "photo", "aria-hidden": "true" }, name.slice(0, 1), picture(photo)),
    h("strong", {}, name),
    role ? h("small", {}, role) : null,
  );

/**
 * @param {HTMLElement} view
 * @param {string} key
 * @param {PhoneTitle} title
 * @param {HTMLElement} top
 * @param {AbortSignal} signal
 */
function draw(view, key, title, top, signal) {
  const { card, seasons, trailer } = title;
  let next = title.next;
  let saved = title.saved;
  let favorite = title.favorite === true;
  let finished = title.finished === true;
  /** @type {"following" | "muted" | "implicit"} */
  let followState = title.following ?? "implicit";
  let hidden = title.hidden === true;
  document.title = `${card.title} | Kunai`;
  cards.set(key, title.backdrop ? { ...card, backdrop: title.backdrop } : card);
  if (title.overview) summaries.set(key, title.overview);
  if (title.backdrop && art.get(key) !== title.backdrop) {
    const backdrop = title.backdrop;
    const wide = picture(backdrop, true);
    // Keep the existing art until the backdrop is usable.
    wide?.addEventListener(
      "load",
      () => {
        if (signal.aborted) return;
        art.set(key, backdrop);
        top.classList.remove("no-wide");
        top.replaceChildren(wide);
      },
      { once: true },
    );
  } else if (!title.backdrop && !art.has(key)) {
    top.classList.add("no-wide");
    top.replaceChildren(...wideArtwork(card, true));
  }
  const series = seasons.length > 0;
  const isEpisodic = series || card.kind === "series" || card.kind === "anime";
  const primary = h("button", {
    class: "go",
    type: "button",
    click: () => {
      if (!guardTap(`play:${key}`)) return;
      void start(key, series ? next : undefined);
    },
  });
  const statusNote = h("p", { class: "small", role: "status", hidden: true });
  /** @param {string} text @param {string} [tone] */
  const say = (text, tone = "ok small") => {
    statusNote.className = tone;
    statusNote.textContent = text;
    statusNote.hidden = false;
  };

  // Primary icon-over-word actions: My list, Follow (series only), Share, More.
  const listBtn = h("button", { class: "title-act", type: "button" });
  flips(
    listBtn,
    saved,
    (now) => {
      saved = now;
      listBtn.setAttribute("aria-pressed", String(now));
      listBtn.replaceChildren(icon(now ? "done" : "list"), h("span", {}, "My list"));
    },
    (on) => ask("/api/save", { key, on }),
  );

  let followBusy = false;
  const followBtn = isEpisodic ? h("button", { class: "title-act", type: "button" }) : null;
  const paintFollow = () => {
    if (!followBtn) return;
    const following = followState === "following";
    followBtn.setAttribute("aria-pressed", String(following));
    followBtn.replaceChildren(
      icon(following ? "done" : "bell"),
      h("span", {}, following ? "Following" : "Follow"),
    );
  };
  /** @param {"following" | "muted" | "implicit"} target @param {() => void} [onPaint] */
  const setFollow = async (target, onPaint) => {
    if (followBusy) return;
    followBusy = true;
    const previous = followState;
    followState = target;
    paintFollow();
    onPaint?.();
    try {
      await ask("/api/follow", { key, state: target });
    } catch (error) {
      followState = previous;
      paintFollow();
      onPaint?.();
      say(message(error), "bad small");
    }
    followBusy = false;
  };
  if (followBtn) {
    followBtn.addEventListener(
      "click",
      () => void setFollow(followState === "following" ? "implicit" : "following"),
    );
    paintFollow();
  }

  const shareUrl = title.shareUrl;
  const shareBtn = shareUrl
    ? h(
        "button",
        {
          class: "title-act",
          type: "button",
          click: async () => {
            statusNote.hidden = true;
            try {
              if (navigator.share) {
                await navigator.share({ title: card.title, url: shareUrl });
                return;
              }
              await navigator.clipboard.writeText(shareUrl);
              say("Link copied.");
            } catch (error) {
              if (error instanceof DOMException && error.name === "AbortError") return;
              say(shareUrl, "small dim");
            }
          },
        },
        icon("share"),
        h("span", {}, "Share"),
      )
    : null;

  // Every episode row has its own button.
  const downloadBtn =
    downloadsSupported() && !isEpisodic
      ? (() => {
          const btn = h(
            "button",
            {
              class: "title-act",
              type: "button",
              click: async () => {
                if (btn.disabled) return;
                btn.disabled = true;
                try {
                  await queueDownload(key, undefined, statusNote);
                } finally {
                  btn.disabled = false;
                }
              },
            },
            icon("download"),
            h("span", {}, "Download"),
          );
          return btn;
        })()
      : null;

  const openMore = () => {
    const resuming = next.resumeSeconds > 0;
    const sheetError = h("p", { class: "bad small", role: "alert", hidden: true });
    const favBtn = sheetToggle(favorite, ["Favorite", "Favorited"], async (on) => {
      await ask("/api/favorite", { key, on });
      favorite = on;
    });
    const upNextBtn = h(
      "button",
      {
        class: "quiet",
        type: "button",
        click: async () => {
          sheetError.hidden = true;
          try {
            const payload = series
              ? { action: "add", key, season: next.season, episode: next.episode }
              : { action: "add", key };
            await ask("/api/queue", payload);
            dismiss();
            say("Added to Up Next.");
          } catch (error) {
            sheetError.textContent = message(error);
            sheetError.hidden = false;
          }
        },
      },
      icon("add"),
      "Add to Up Next",
    );
    const muteBtn = isEpisodic
      ? (() => {
          const btn = h("button", { class: "quiet", type: "button" });
          const paintMute = () => {
            const muted = followState === "muted";
            btn.setAttribute("aria-pressed", String(muted));
            btn.replaceChildren(
              icon(muted ? "done" : "none"),
              muted ? "Muted" : "Mute new episodes",
            );
          };
          btn.addEventListener(
            "click",
            () => void setFollow(followState === "muted" ? "implicit" : "muted", paintMute),
          );
          paintMute();
          return btn;
        })()
      : null;
    const watchedBtn =
      series || card.kind === "series"
        ? null
        : sheetToggle(finished, ["Mark watched", "Watched"], async (on) => {
            await ask("/api/watched", { key, on });
            finished = on;
          });
    const hideBtn = h("button", { class: "quiet", type: "button" });
    let hiding = false;
    const paintHide = () => {
      hideBtn.setAttribute("aria-pressed", String(hidden));
      hideBtn.replaceChildren(
        icon(hidden ? "done" : "none"),
        hidden ? "Hidden from picks" : "Not interested",
      );
    };
    hideBtn.addEventListener("click", async () => {
      if (hiding) return;
      hiding = true;
      const previous = hidden;
      hidden = !hidden;
      paintHide();
      try {
        await ask("/api/not-interested", { key, hidden });
        dispatchEvent(new Event("librarychange"));
      } catch (error) {
        hidden = previous;
        paintHide();
        sheetError.textContent = message(error);
        sheetError.hidden = false;
      }
      hiding = false;
    });
    paintHide();
    const trailerBtn = trailer
      ? h(
          "button",
          {
            class: "quiet",
            type: "button",
            click: async () => {
              sheetError.hidden = true;
              const failed = await openOutside(trailer);
              if (failed) {
                sheetError.textContent = failed;
                sheetError.hidden = false;
              } else dismiss();
            },
          },
          icon("play"),
          "Trailer",
        )
      : null;
    const restartBtn = resuming
      ? h(
          "button",
          {
            class: "quiet",
            type: "button",
            click: () => {
              dismiss();
              void start(key, series ? next : undefined, 0);
            },
          },
          icon("rewind"),
          "Play from the start",
        )
      : null;
    sheet(
      "More",
      h(
        "div",
        { class: "source" },
        favBtn,
        upNextBtn,
        watchedBtn,
        muteBtn,
        hideBtn,
        trailerBtn,
        restartBtn,
        sheetError,
      ),
    );
  };

  const moreBtn = h(
    "button",
    { class: "title-act", type: "button", click: openMore },
    icon("more"),
    h("span", {}, "More"),
  );

  /** @param {PhoneTitle} latest */
  const updateActions = (latest) => {
    next = latest.next;
    finished = latest.finished === true;
    const resuming = next.resumeSeconds > 0;
    const label = series
      ? (resuming ? "Resume " : "Play ") + code(next)
      : resuming
        ? "Resume from " + clock(next.resumeSeconds)
        : "Play";
    primary.replaceChildren(icon("play"), label);
  };
  updateActions(title);
  const overview = title.overview
    ? (() => {
        const expandable = title.overview.length > 135;
        const text = h(
          "p",
          { class: expandable ? "dim synopsis clamped" : "dim synopsis" },
          title.overview,
        );
        if (!expandable) return text;
        let expanded = false;
        const toggle = h(
          "button",
          {
            class: "synopsis-toggle",
            type: "button",
            "aria-expanded": "false",
            click: () => {
              expanded = !expanded;
              text.classList.toggle("clamped", !expanded);
              toggle.setAttribute("aria-expanded", String(expanded));
              toggle.textContent = expanded ? "Show less" : "Read more";
            },
          },
          "Read more",
        );
        return h("div", { class: "synopsis-wrap" }, text, toggle);
      })()
    : null;
  const similar = h("div");
  const episodes = series
    ? episodeList({ key, seasons, at: next, signal, choose: (episode) => void start(key, episode) })
    : null;

  view.replaceChildren(
    top,
    h(
      "div",
      { class: "title" },
      h("h1", {}, card.title),
      h(
        "p",
        { class: "small dim" },
        h("span", { class: card.kind }, KINDS[card.kind]),
        ...[...title.facts, ...title.genres.slice(0, 2)].map((fact) => ` · ${fact}`),
      ),
      title.note ? h("p", { class: "small" }, title.note) : null,
      h(
        "div",
        { class: "title-controls" },
        primary,
        h("div", { class: "title-bar" }, listBtn, followBtn, downloadBtn, shareBtn, moreBtn),
      ),
      statusNote,
      overview,
    ),
    ...(episodes
      ? [h("section", { class: "row inline-episodes" }, h("h2", {}, "Episodes"), episodes)]
      : []),
    similar,
    ...(title.cast.length > 0
      ? [
          h(
            "section",
            { class: "row" },
            h("h2", {}, "Cast"),
            h("div", { class: "strip" }, ...title.cast.map(face)),
          ),
        ]
      : []),
  );

  const sheetRoot = view.closest(".sheet");
  if (sheetRoot instanceof HTMLElement) focusLayer(sheetRoot);

  let refresh = 0;
  addEventListener(
    "librarychange",
    async (event) => {
      if (!(event instanceof CustomEvent) || event.detail !== key) return;
      const request = ++refresh;
      /** @type {PhoneTitle|null} */
      const latest = await askKnown("/api/title?" + new URLSearchParams({ key }), signal).catch(
        () => null,
      );
      if (!latest || signal.aborted || request !== refresh) return;
      updateActions(latest);
    },
    { signal },
  );
  void addSimilar(similar, key, signal);
  // Someone who stays on the page will probably tap Play, so Kunai looks for the stream now.
  setTimeout(() => {
    const words = { key, season: next.season, episode: next.episode };
    if (!signal.aborted) void ask("/api/ready", words, signal).catch(() => {});
  }, STAYS_MS);
}

/** Without it the page is only shorter. @param {HTMLElement} place @param {string} key @param {AbortSignal} signal */
async function addSimilar(place, key, signal) {
  /** @type {{ cards: PhoneCard[] } | null} */
  const found = await ask(`/api/similar?${new URLSearchParams({ key })}`, undefined, signal).catch(
    () => null,
  );
  if (!signal.aborted && found && found.cards.length > 0) {
    similarCards.set(key, found.cards);
    place.replaceChildren(drawing.similar(found.cards));
  }
}
