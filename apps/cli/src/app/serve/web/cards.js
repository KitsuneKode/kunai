/**
 * Titles as they stand in rows and lists.
 *
 * @import { PhoneCard } from "../phone-types"
 */

import { h, icon, meter, picture } from "./parts.js";
import { go } from "./places.js";
import { start } from "./player.js";
import { cards } from "./talk.js";

export const KINDS = { anime: "Anime", series: "Series", film: "Film" };

/** Where Play goes when Kunai has not said: the start. @param {PhoneCard} card */
const firstOf = ({ kind, episode }) =>
  episode ?? (kind === "film" ? undefined : { season: 1, episode: 1 });

/** @param {PhoneCard} card */
export const factsOf = (card) => [
  h("span", { class: card.kind }, KINDS[card.kind]),
  card.year && card.year !== "?" ? ` ${card.year}` : null,
];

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
        resume ? "Continue" : "Details",
        card.title,
        card.detail ?? KINDS[card.kind],
      ].join(", "),
      type: "button",
      click: () =>
        resume ? void start(card.key, card.episode) : go({ view: "title", key: card.key }),
    },
    h("span", { class: "poster" }, card.title, picture(card.poster), meter(card.progress)),
    h("strong", {}, card.title),
    h("small", {}, ...(card.detail ? [card.detail] : factsOf(card))),
  );
}

/** @param {readonly PhoneCard[]} some */
export const grid = (some) =>
  h("div", { class: "grid found" }, ...some.map((card) => cardButton(card)));

/** @param {string} label @param {readonly PhoneCard[]} some */
export const row = (label, some) =>
  h(
    "section",
    { class: "row" },
    h("h2", {}, label),
    h(
      "div",
      { class: "strip" },
      // What was started or is waiting plays at once; anything else opens its page.
      ...some.map((card) => cardButton(card, card.detail !== undefined)),
    ),
  );

/** The first thing on the home page: what you were watching, or the most popular title. @param {PhoneCard} card */
export function leadCard(card) {
  cards.set(card.key, card);
  const resuming = card.detail !== undefined;
  const open = () => go({ view: "title", key: card.key });
  return h(
    "section",
    { class: "lead", "data-kind": card.kind, "aria-label": card.title },
    h(
      "button",
      { class: "lead-picture", type: "button", "aria-label": `About ${card.title}`, click: open },
      picture(card.poster?.replace("/w342/", "/w780/"), true),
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
          { class: "go", type: "button", click: () => void start(card.key, firstOf(card)) },
          icon("play"),
          resuming ? "Continue" : "Play",
        ),
        h("button", { class: "quiet", type: "button", click: open }, "Details"),
      ),
    ),
  );
}
