/**
 * The page of one title.
 *
 * @import { PhoneCard, PhonePerson, PhoneTitle } from "../phone-types"
 */

import { factsOf, KINDS, row } from "./cards.js";
import { downloadsSupported, queueDownload } from "./downloads.js";
import { episodeList } from "./episodes.js";
import { sheet } from "./layers.js";
import { clock, code, flips, h, icon, message, picture } from "./parts.js";
import { start } from "./player.js";
import { problem, titleBones } from "./states.js";
import { art, ask, askKnown, cards, openOutside } from "./talk.js";

/** Long enough to tell reading a title from passing by. */
const STAYS_MS = 400;

/**
 * @param {HTMLElement} view
 * @param {string} key
 * @param {AbortSignal} signal
 */
export async function showTitle(view, key, signal) {
  const top = h(
    "div",
    { class: "backdrop" },
    picture(art.get(key) ?? cards.get(key)?.poster, true),
  );
  const rest = h("div", {}, titleBones());
  // What the list already said is drawn at once.
  const card = cards.get(key);
  view.replaceChildren(
    top,
    ...(card
      ? [
          h(
            "div",
            { class: "title" },
            h("h1", {}, card.title),
            h("p", { class: "small dim" }, ...factsOf(card)),
          ),
        ]
      : []),
    rest,
  );

  document.title = `${card?.title ?? "Title"} | Kunai`;
  try {
    /** @type {PhoneTitle} */
    const title = await askKnown(`/api/title?${new URLSearchParams({ key })}`, signal);
    if (signal.aborted) return;
    draw(view, key, title, top, signal);
  } catch (error) {
    if (!signal.aborted)
      rest.replaceChildren(problem(message(error), () => void showTitle(view, key, signal)));
  }
}

/**
 * A button that is on or off, changes at once and goes back when Kunai says no.
 *
 * @param {boolean} on
 * @param {[string, string]} words Off, on.
 * @param {(on: boolean) => Promise<unknown>} change
 */
function toggle(on, words, change) {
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
    h("span", { class: "photo" }, name.slice(0, 1), picture(photo)),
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
  document.title = `${card.title} | Kunai`;
  cards.set(key, card);
  if (title.backdrop && !art.has(key)) {
    const backdrop = title.backdrop;
    const wide = picture(backdrop, true);
    // Keep the poster until the backdrop is usable. A failed image must not
    // leave an empty rectangle above the title or poison the player artwork.
    wide?.addEventListener(
      "load",
      () => {
        if (signal.aborted) return;
        art.set(key, backdrop);
        top.replaceChildren(wide);
      },
      { once: true },
    );
  }
  const series = seasons.length > 0;
  const isEpisodic = series || card.kind === "series" || card.kind === "anime";
  const primary = h("button", {
    class: "go",
    type: "button",
    click: () => void start(key, series ? next : undefined),
  });
  const restart = h(
    "button",
    {
      class: "quiet",
      type: "button",
      click: () => void start(key, series ? next : undefined, 0),
    },
    "Play from the start",
  );
  // A series whose seasons did not load is still a series.
  const followControl = isEpisodic
    ? (() => {
        const followBtn = h("button", { class: "quiet", type: "button" });
        const muteBtn = h("button", { class: "quiet", type: "button" });
        /** @type {"following" | "muted" | "implicit"} */
        let state = title.following ?? "implicit";
        let busy = false;
        const paint = () => {
          const following = state === "following";
          const muted = state === "muted";
          followBtn.setAttribute("aria-pressed", String(following));
          followBtn.replaceChildren(
            icon(following ? "done" : "add"),
            following ? "Following" : "Follow",
          );
          muteBtn.setAttribute("aria-pressed", String(muted));
          muteBtn.replaceChildren(muted ? "Muted" : "Mute");
        };
        /** @param {"following" | "muted" | "implicit"} target */
        const update = async (target) => {
          if (busy) return;
          busy = true;
          const previous = state;
          state = target;
          paint();
          try {
            await ask("/api/follow", { key, state: target });
          } catch (error) {
            state = previous;
            paint();
            const note = h("p", { class: "bad small", role: "alert" }, message(error));
            muteBtn.after(note);
            setTimeout(() => note.remove(), 6000);
          }
          busy = false;
        };
        followBtn.addEventListener(
          "click",
          () => void update(state === "following" ? "implicit" : "following"),
        );
        muteBtn.addEventListener(
          "click",
          () => void update(state === "muted" ? "implicit" : "muted"),
        );
        paint();
        return [followBtn, muteBtn];
      })()
    : [];
  const watched =
    series || card.kind === "series"
      ? null
      : toggle(title.finished === true, ["Mark watched", "Watched"], (on) =>
          ask("/api/watched", { key, on }),
        );
  const downloadBtn = downloadsSupported()
    ? h(
        "button",
        {
          class: "quiet",
          type: "button",
          click: () => void queueDownload(key, series ? next : undefined, queueNote),
        },
        "Download",
      )
    : null;
  const trailerNote = h("p", { class: "bad small", role: "alert", hidden: true });
  const queueNote = h("p", { class: "small", role: "status", hidden: true });
  const shareUrl = title.shareUrl;
  const shareBtn = shareUrl
    ? h(
        "button",
        {
          class: "quiet",
          type: "button",
          click: async () => {
            queueNote.hidden = true;
            try {
              if (navigator.share) {
                await navigator.share({ title: card.title, url: shareUrl });
                return;
              }
              await navigator.clipboard.writeText(shareUrl);
              queueNote.className = "ok small";
              queueNote.textContent = "Link copied.";
              queueNote.hidden = false;
            } catch (error) {
              if (error instanceof DOMException && error.name === "AbortError") return;
              queueNote.className = "small dim";
              queueNote.textContent = shareUrl;
              queueNote.hidden = false;
            }
          },
        },
        "Share",
      )
    : null;
  const notInterestedBtn = h("button", { class: "quiet", type: "button" });
  let hidden = title.hidden === true;
  let hiding = false;
  const paintHidden = () => {
    notInterestedBtn.setAttribute("aria-pressed", String(hidden));
    notInterestedBtn.textContent = hidden ? "Hidden from picks" : "Not interested";
  };
  notInterestedBtn.addEventListener("click", async () => {
    if (hiding) return;
    hiding = true;
    const prev = hidden;
    hidden = !hidden;
    paintHidden();
    try {
      await ask("/api/not-interested", { key, hidden });
      dispatchEvent(new Event("librarychange"));
    } catch (error) {
      hidden = prev;
      paintHidden();
      queueNote.className = "bad small";
      queueNote.textContent = message(error);
      queueNote.hidden = false;
    }
    hiding = false;
  });
  paintHidden();
  const addQueue = h(
    "button",
    {
      class: "quiet",
      type: "button",
      click: async () => {
        queueNote.hidden = true;
        try {
          await ask("/api/queue", {
            action: "add",
            key,
            ...(series ? { season: next.season, episode: next.episode } : {}),
          });
          queueNote.className = "ok small";
          queueNote.textContent = "Added to Up Next.";
          queueNote.hidden = false;
        } catch (error) {
          queueNote.className = "bad small";
          queueNote.textContent = message(error);
          queueNote.hidden = false;
        }
      },
    },
    icon("add"),
    "Up Next",
  );
  /** @param {PhoneTitle} latest */
  const updateActions = (latest) => {
    next = latest.next;
    const resuming = next.resumeSeconds > 0;
    const label = series
      ? (resuming ? "Continue " : "Play ") + code(next)
      : resuming
        ? "Continue from " + clock(next.resumeSeconds)
        : "Play";
    primary.replaceChildren(icon("play"), label);
    restart.hidden = !resuming;
    watched?.sync(latest.finished === true);
  };
  updateActions(title);
  const overview = title.overview ? h("p", { class: "dim synopsis" }, title.overview) : null;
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
      primary,
      h(
        "div",
        { class: "actions" },
        toggle(title.saved, ["My list", "On my list"], (on) => ask("/api/save", { key, on })),
        toggle(title.favorite === true, ["Favorite", "Favorited"], (on) =>
          ask("/api/favorite", { key, on }),
        ),
        ...followControl,
        addQueue,
        downloadBtn,
        watched,
        shareBtn,
        notInterestedBtn,
        trailer
          ? h(
              "button",
              {
                class: "quiet",
                type: "button",
                click: async () => {
                  trailerNote.hidden = true;
                  const failed = await openOutside(trailer);
                  if (failed) {
                    trailerNote.textContent = failed;
                    trailerNote.hidden = false;
                  }
                },
              },
              "Trailer",
            )
          : null,
        restart,
      ),
      trailerNote,
      queueNote,
      overview,
    ),
    ...(episodes
      ? [
          h(
            "div",
            { class: "episode-link" },
            h(
              "button",
              { class: "quiet", click: () => sheet("Episodes", episodes) },
              icon("list"),
              "Episodes · " + seasons.length + (seasons.length === 1 ? " season" : " seasons"),
            ),
          ),
        ]
      : []),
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
    similar,
  );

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
  if (!signal.aborted && found && found.cards.length > 0)
    place.replaceChildren(row("More like this", found.cards));
}
