/**
 * Titles as they stand in rows and lists.
 *
 * @import { PhoneCard } from "../phone-types"
 */

import { flips, guardTap, h, icon, meter, picture } from "./parts.js";
import { go } from "./places.js";
import { start } from "./player.js";
import { ask, cards } from "./talk.js";

export const KINDS = { anime: "Anime", series: "Series", film: "Film" };

const RECENTS_KEY = "kunai-recent-searches";
const MAX_RECENTS = 8;

/** @returns {string[]} */
export function loadRecents() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((v) => typeof v === "string" && v.trim()).slice(0, MAX_RECENTS)
      : [];
  } catch {
    return [];
  }
}

/** @param {string[]} list */
export function saveRecents(list) {
  try {
    if (list.length === 0) localStorage.removeItem(RECENTS_KEY);
    else localStorage.setItem(RECENTS_KEY, JSON.stringify(list.slice(0, MAX_RECENTS)));
  } catch {
    // Storage may be unavailable in private browsing.
  }
}

/** @param {string} term */
export function rememberSearch(term) {
  const clean = term.trim();
  if (clean.length < 2) return;
  const lower = clean.toLowerCase();
  saveRecents([clean, ...loadRecents().filter((i) => i.toLowerCase() !== lower)]);
}

/** @param {(term: string) => void} onPick @param {() => void} onChange */
export function recentSearchesSection(onPick, onChange) {
  const recents = loadRecents();
  if (recents.length === 0) return null;
  return h(
    "section",
    { class: "row recents-row", "aria-label": "Recent searches" },
    h(
      "div",
      { class: "section-head" },
      h("h2", {}, "Recent searches"),
      h(
        "button",
        {
          type: "button",
          class: "chip-action",
          click: () => {
            saveRecents([]);
            onChange();
          },
        },
        "Clear",
      ),
    ),
    h(
      "div",
      { class: "recent-chips" },
      ...recents.map((term) =>
        h(
          "span",
          { class: "recent-pill" },
          h("button", { type: "button", class: "recent-go", click: () => onPick(term) }, term),
          h(
            "button",
            {
              type: "button",
              class: "recent-del",
              "aria-label": `Remove ${term} from recent searches`,
              click: () => {
                saveRecents(loadRecents().filter((i) => i.toLowerCase() !== term.toLowerCase()));
                onChange();
              },
            },
            icon("failed"),
          ),
        ),
      ),
    ),
  );
}

/** Where Play goes when Kunai has not said: the start. @param {PhoneCard} card */
const firstOf = ({ kind, episode }) =>
  episode ?? (kind === "film" ? undefined : { season: 1, episode: 1 });

/** @param {PhoneCard} card */
export const factsOf = (card) => [
  h("span", { class: card.kind }, KINDS[card.kind]),
  card.year && card.year !== "?" ? ` ${card.year}` : null,
];

/**
 * Landscape art frame: real backdrop first, else blurred-poster-plus-portrait
 * composition, else a designed kind-tinted monogram fallback.
 *
 * @param {PhoneCard} card
 * @param {boolean} [soon]
 */
export function wideArtwork(card, soon = false) {
  if (card.backdrop) {
    const img = picture(card.backdrop, soon);
    if (img) return [img];
  }
  if (card.poster) {
    const bg = picture(card.poster, soon);
    const fg = picture(card.poster, soon);
    if (bg && fg) {
      bg.classList.add("art-blur");
      fg.classList.add("art-contain");
      return [bg, fg];
    }
  }
  return [
    h(
      "span",
      { class: "art-fallback", "data-kind": card.kind, "aria-hidden": "true" },
      h("span", { class: "art-kind" }, KINDS[card.kind]),
      h("span", { class: "art-initial" }, card.title.slice(0, 1).toUpperCase()),
    ),
  ];
}

/**
 * @param {PhoneCard} card
 * @param {boolean} [resume] Whether a tap plays it instead of opening its page.
 */
export function cardButton(card, resume = false) {
  cards.set(card.key, card);
  return h(
    "button",
    {
      class: "card",
      "data-kind": card.kind,
      "aria-label": [
        resume ? "Resume" : "Details",
        card.title,
        card.detail ?? KINDS[card.kind],
      ].join(", "),
      type: "button",
      click: () => {
        if (!guardTap(`card:${card.key}`)) return;
        if (resume) void start(card.key, card.episode);
        else go({ view: "title", key: card.key });
      },
    },
    h("span", { class: "poster" }, card.title, picture(card.poster), meter(card.progress)),
    h("strong", {}, card.title),
    h("small", {}, ...(card.detail ? [card.detail] : factsOf(card))),
  );
}

/** Landscape Continue watching card: wide still, play badge, progress bar, one tap resumes. @param {PhoneCard} card */
export function wideCardButton(card) {
  cards.set(card.key, card);
  return h(
    "button",
    {
      class: "card wide",
      "data-kind": card.kind,
      "aria-label": ["Resume", card.title, card.detail ?? KINDS[card.kind]].join(", "),
      type: "button",
      click: () => {
        if (!guardTap(`wide:${card.key}`)) return;
        void start(card.key, firstOf(card));
      },
    },
    h(
      "span",
      { class: card.backdrop ? "still-card" : "still-card no-wide" },
      ...wideArtwork(card, true),
      h("span", { class: "play-badge", "aria-hidden": "true" }, icon("play")),
      meter(card.progress),
    ),
    h("strong", {}, card.title),
    h("small", {}, card.detail ?? KINDS[card.kind]),
  );
}

/** @param {readonly PhoneCard[]} some */
export const grid = (some) =>
  h("div", { class: "grid found" }, ...some.map((card) => cardButton(card)));

/** @param {string} label @param {readonly PhoneCard[]} some @param {{ wide?: boolean }} [options] */
export const row = (label, some, options = {}) => {
  const wide = options.wide ?? label === "Continue watching";
  return h(
    "section",
    { class: wide ? "row continue-row" : "row", "data-row-label": label },
    h("h2", {}, label),
    h(
      "div",
      { class: wide ? "strip wide-strip" : "strip", "data-row-label": label },
      ...some.map((card) => (wide ? wideCardButton(card) : cardButton(card, false))),
    ),
  );
};

/**
 * Featured hero on Home: readable landscape art, one primary Play button, and My list toggle.
 * @param {PhoneCard} card
 */
export function leadCard(card) {
  cards.set(card.key, card);
  const resuming = card.detail !== undefined;
  const open = () => {
    if (!guardTap(`lead:${card.key}`)) return;
    go({ view: "title", key: card.key });
  };
  const listBtn = h("button", { class: "quiet", type: "button" });
  flips(
    listBtn,
    card.saved === true,
    (now) => {
      listBtn.setAttribute("aria-pressed", String(now));
      listBtn.replaceChildren(icon(now ? "done" : "add"), now ? "In my list" : "My list");
    },
    (on) => ask("/api/save", { key: card.key, on }),
  );
  return h(
    "section",
    { class: "lead", "data-kind": card.kind, "aria-label": card.title },
    h(
      "button",
      {
        class: card.backdrop ? "lead-picture" : "lead-picture no-wide",
        type: "button",
        "aria-label": `About ${card.title}`,
        click: open,
      },
      ...wideArtwork(card, true),
    ),
    h(
      "div",
      { class: "lead-words" },
      h("h1", {}, card.title),
      h("p", { class: "small dim" }, ...(card.detail ? [card.detail] : factsOf(card))),
      card.progress ? h("div", { class: "lead-meter" }, meter(card.progress)) : null,
      h(
        "div",
        { class: "actions" },
        h(
          "button",
          {
            class: "go",
            type: "button",
            click: () => {
              if (!guardTap(`play:${card.key}`)) return;
              void start(card.key, firstOf(card));
            },
          },
          icon("play"),
          resuming ? "Resume" : "Play",
        ),
        listBtn,
      ),
    ),
  );
}
