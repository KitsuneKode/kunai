/**
 * The Filters sheet and saved-filter dialogs. Every group, choice and label
 * comes from the server's shared filter model.
 *
 * @import { PhoneCategory, PhoneFilterChoice, PhoneFilterGroup, PhoneFilters, PhoneLane, PhoneSavedFilter } from "../phone-types"
 */

import { dismiss, sheet } from "./layers.js";
import { h, icon, keepFocus, message } from "./parts.js";
import { problem } from "./states.js";
import { ask } from "./talk.js";

/**
 * @param {PhoneFilterChoice} choice
 * @param {boolean} canExclude
 */
function choiceAriaLabel(choice, canExclude) {
  if (choice.state === "on") return `${choice.label}, included`;
  if (choice.state === "not") return `${choice.label}, ruled out`;
  return canExclude ? `${choice.label}, tap to include` : choice.label;
}

/**
 * @param {{
 *   lane: PhoneLane,
 *   filter: string,
 *   onApply: (next: { lane: PhoneLane, filter: string }) => void,
 *   onSaved?: () => void,
 * }} options
 */
export function openFilters({ lane, filter, onApply, onSaved }) {
  /** @type {{ lane: PhoneLane, filter: string } | null} */
  let applied = null;
  let currentLane = lane;
  let currentFilter = filter;
  let serial = 0;
  /** @type {AbortController} */
  let controller = new AbortController();

  const body = h(
    "div",
    { class: "filters-body" },
    h("p", { class: "dim", role: "status" }, "Loading filters…"),
  );
  const foot = h("div", { class: "filter-foot" });
  const wrap = h("div", { class: "filters-sheet" }, body, foot);

  /**
   * @param {PhoneLane} targetLane
   * @param {string} targetFilter
   * @param {string} [noticeText]
   * @param {string} [typedYear]
   * @param {HTMLElement} [yearErrorNode]
   */
  async function load(targetLane, targetFilter, noticeText, typedYear, yearErrorNode) {
    controller.abort();
    controller = new AbortController();
    const { signal } = controller;
    const mine = ++serial;
    const params = new URLSearchParams({ lane: targetLane });
    if (targetFilter) params.set("f", targetFilter);
    if (typedYear !== undefined) params.set("year", typedYear);
    try {
      /** @type {PhoneFilters} */
      const model = await ask(`/api/filters?${params}`, undefined, signal);
      if (signal.aborted || mine !== serial) return;
      currentLane = model.lane;
      currentFilter = model.f;
      draw(model, noticeText ?? model.notice);
    } catch (error) {
      if (signal.aborted || mine !== serial) return;
      if (yearErrorNode) {
        yearErrorNode.textContent = message(error);
        return;
      }
      body.replaceChildren(
        problem(message(error), () => void load(targetLane, targetFilter, noticeText)),
      );
    }
  }

  /** @param {PhoneFilterGroup} group */
  function renderGroup(group) {
    const head = h(
      "div",
      { class: "filter-group-head" },
      h("h3", {}, group.label),
      group.summary ? h("span", { class: "filter-summary small dim" }, group.summary) : null,
      group.clear !== undefined
        ? h(
            "button",
            {
              class: "filter-group-clear small",
              type: "button",
              "data-focus-key": `clear:${group.key}`,
              "aria-label": `Clear ${group.label}`,
              click: () => void load(currentLane, group.clear ?? ""),
            },
            "Clear",
          )
        : null,
    );

    const pills = h(
      "div",
      { class: "filter-choices" },
      ...group.choices.map((choice) =>
        h(
          "button",
          {
            type: "button",
            class: "filter-pill",
            "data-focus-key": `choice:${group.key}:${choice.id}`,
            "data-state": choice.state,
            "aria-pressed": choice.state === "off" ? "false" : "true",
            "aria-label": choiceAriaLabel(choice, group.canExclude),
            click: () => void load(currentLane, choice.next, choice.drop),
          },
          choice.state === "on" ? icon("done") : choice.state === "not" ? icon("failed") : null,
          choice.state === "not" ? `not ${choice.label}` : choice.label,
        ),
      ),
    );

    /** @type {HTMLElement | null} */
    let customYear = null;
    if (group.key === "year") {
      const yearField = h("input", {
        type: "text",
        inputmode: "text",
        placeholder: "Any year (1994 or 1990-1999)",
        "data-focus-key": "year:input",
        "aria-label": "Custom year or range",
        autocomplete: "off",
      });
      const yearError = h("p", { class: "bad small", role: "alert" });
      customYear = h(
        "div",
        { class: "year-custom" },
        h(
          "form",
          {
            class: "year-form",
            submit: (event) => {
              event.preventDefault();
              yearError.textContent = "";
              const typed = yearField.value.trim();
              if (!typed) return;
              void load(currentLane, currentFilter, undefined, typed, yearError);
            },
          },
          yearField,
          h("button", { class: "quiet", type: "submit", "data-focus-key": "year:submit" }, "Set"),
        ),
        yearError,
      );
    }

    return h(
      "section",
      { class: "filter-group" },
      head,
      group.canExclude
        ? h("p", { class: "small dim filter-hint" }, "Tap once to include, twice to rule out.")
        : null,
      pills,
      customYear,
    );
  }

  /** @param {PhoneFilters} model @param {string} [noticeText] */
  function draw(model, noticeText) {
    const laneSwitch = h(
      "div",
      { class: "lane-switch", role: "group", "aria-label": "Catalog" },
      ...model.lanes.map((option) =>
        h(
          "button",
          {
            type: "button",
            class: "lane-option",
            "data-focus-key": `lane:${option.id}`,
            "aria-pressed": option.id === model.lane ? "true" : "false",
            click: () => {
              if (option.id === model.lane) return;
              void load(option.id, option.f, option.drop);
            },
          },
          option.label,
        ),
      ),
    );

    const activeRow =
      model.chips.length > 0
        ? h(
            "div",
            { class: "chips-list sheet-chips" },
            ...model.chips.map((chip) =>
              h(
                "button",
                {
                  type: "button",
                  class: chip.excluded ? "chip excluded" : "chip",
                  "data-focus-key": `chip:${chip.key}:${chip.label}`,
                  "aria-label": `Remove ${chip.label}`,
                  click: () => void load(model.lane, chip.without),
                },
                chip.label,
                icon("failed"),
              ),
            ),
          )
        : null;

    const noteNode = noticeText
      ? h("p", { class: "filter-note small", role: "status" }, noticeText)
      : null;

    const showLabel =
      model.chips.length > 0 ? `Show results (${model.chips.length})` : "Show results";
    const saveAction = model.canSave
      ? [
          h(
            "button",
            {
              class: "quiet",
              type: "button",
              "data-focus-key": "foot:save",
              click: () =>
                openSaveFilter({
                  lane: model.lane,
                  f: model.f,
                  defaultName: model.defaultName,
                  onSaved: () => {
                    onSaved?.();
                    draw(model, "Saved to Yours.");
                  },
                }),
            },
            "Save",
          ),
        ]
      : [];
    const fallbacks = [...model.chips.map((chip) => `chip:${chip.key}:${chip.label}`), "foot:show"];
    keepFocus(
      wrap,
      () => {
        body.replaceChildren(
          laneSwitch,
          ...[activeRow, noteNode].filter((node) => node !== null),
          ...model.groups.map(renderGroup),
        );
        foot.replaceChildren(
          h(
            "button",
            {
              class: "quiet",
              type: "button",
              "data-focus-key": "foot:clear",
              disabled: !model.f,
              click: () => void load(model.lane, ""),
            },
            "Clear",
          ),
          ...saveAction,
          h(
            "button",
            {
              class: "go",
              type: "button",
              "data-focus-key": "foot:show",
              click: () => {
                applied = { lane: model.lane, filter: model.f };
                dismiss();
              },
            },
            showLabel,
          ),
        );
      },
      fallbacks,
    );
  }

  const root = sheet("Filters", wrap, () => {
    controller.abort();
    if (applied) {
      const next = applied;
      queueMicrotask(() => onApply(next));
    }
  });
  root.classList.add("filters-dialog");
  void load(lane, filter);
}

/**
 * @param {{
 *   lane: PhoneLane,
 *   f: string,
 *   defaultName: string,
 *   onSaved: (item: PhoneSavedFilter) => void,
 * }} options
 */
export function openSaveFilter({ lane, f, defaultName, onSaved }) {
  const field = h("input", {
    type: "text",
    name: "name",
    maxlength: "80",
    required: true,
    placeholder: "Name this filter",
    "aria-label": "Filter name",
    autocomplete: "off",
  });
  field.value = defaultName;
  const said = h("p", { class: "bad small", role: "alert" });
  const saveButton = h("button", { class: "go", type: "submit" }, "Save");
  /** @type {PhoneSavedFilter | null} */
  let savedItem = null;

  const form = h(
    "form",
    {
      class: "source",
      submit: async (event) => {
        event.preventDefault();
        const name = field.value.trim();
        if (!name) {
          said.textContent = "Enter a short name for this filter.";
          field.focus();
          return;
        }
        said.textContent = "";
        saveButton.disabled = true;
        try {
          /** @type {{ item: PhoneSavedFilter }} */
          const answer = await ask("/api/saved-filters", { lane, f, name });
          savedItem = answer.item;
          dismiss();
        } catch (error) {
          saveButton.disabled = false;
          said.textContent = message(error);
        }
      },
    },
    h("p", { class: "small dim" }, "Appears under Yours in Search so you can reuse it in one tap."),
    h("label", { class: "field-label" }, "Name", field),
    said,
    saveButton,
    h("button", { class: "quiet", type: "button", click: dismiss }, "Cancel"),
  );

  sheet("Save filter", form, () => {
    if (savedItem) {
      const item = savedItem;
      queueMicrotask(() => onSaved(item));
    }
  });
  field.focus({ preventScroll: true });
  field.select();
}

/**
 * @param {{
 *   item: PhoneCategory,
 *   onRenamed: (updated: PhoneSavedFilter) => void,
 * }} options
 */
export function openRenameFilter({ item, onRenamed }) {
  if (!item.savedId) return;
  const field = h("input", {
    type: "text",
    name: "name",
    maxlength: "80",
    required: true,
    "aria-label": "New filter name",
    autocomplete: "off",
  });
  field.value = item.name;
  const said = h("p", { class: "bad small", role: "alert" });
  const saveButton = h("button", { class: "go", type: "submit" }, "Save");
  /** @type {PhoneSavedFilter | null} */
  let updatedItem = null;

  const form = h(
    "form",
    {
      class: "source",
      submit: async (event) => {
        event.preventDefault();
        const name = field.value.trim();
        if (!name) {
          said.textContent = "Enter a short name for this filter.";
          field.focus();
          return;
        }
        said.textContent = "";
        saveButton.disabled = true;
        try {
          /** @type {{ item: PhoneSavedFilter }} */
          const answer = await ask("/api/saved-filters/rename", { id: item.savedId, name });
          updatedItem = answer.item;
          dismiss();
        } catch (error) {
          saveButton.disabled = false;
          said.textContent = message(error);
        }
      },
    },
    h("label", { class: "field-label" }, "Name", field),
    said,
    saveButton,
    h("button", { class: "quiet", type: "button", click: dismiss }, "Cancel"),
  );

  sheet("Rename filter", form, () => {
    if (updatedItem) {
      const next = updatedItem;
      queueMicrotask(() => onRenamed(next));
    }
  });
  field.focus({ preventScroll: true });
  field.select();
}

/**
 * @param {{
 *   item: PhoneCategory,
 *   onRemoved: () => void,
 * }} options
 */
export function openRemoveFilter({ item, onRemoved }) {
  if (!item.savedId) return;
  const words = h("p", { class: "small", role: "status" }, "Remove this saved filter from Yours?");
  const removeButton = h("button", { class: "go", type: "button" }, "Remove");
  let removed = false;

  removeButton.addEventListener("click", async () => {
    removeButton.disabled = true;
    try {
      await ask("/api/saved-filters/remove", { id: item.savedId });
      removed = true;
      dismiss();
    } catch (error) {
      removeButton.disabled = false;
      words.classList.add("bad");
      words.textContent = message(error);
    }
  });

  const box = h(
    "div",
    { class: "source" },
    words,
    removeButton,
    h("button", { class: "quiet", type: "button", click: dismiss }, "Keep"),
  );

  sheet(`Remove ${item.name}?`, box, () => {
    if (removed) queueMicrotask(() => onRemoved());
  });
}
