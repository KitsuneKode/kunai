import type { TitleControlAction, TitleControlContext } from "./title-control-actions";
import { buildTitleControlActions } from "./title-control-actions";

export type TitleControlMenuGroupId = "primary" | "providers-data" | "this-title";

export type TitleControlMenuGroup = {
  readonly id: TitleControlMenuGroupId;
  readonly label: string;
  /** Primary is always visible; secondary groups start collapsed. */
  readonly disclosed: boolean;
  readonly actions: readonly TitleControlAction[];
};

export type TitleControlMenuModel = {
  readonly title: string;
  readonly subtitle: string;
  readonly groups: readonly TitleControlMenuGroup[];
  /** Poster for the Current Selection pane; absent when the title has none. */
  readonly posterUrl?: string;
};

const GROUP_LABELS: Record<TitleControlMenuGroupId, string> = {
  primary: "Play",
  "providers-data": "Sources",
  "this-title": "This title",
};

const GROUP_ORDER: readonly TitleControlMenuGroupId[] = ["primary", "providers-data", "this-title"];

/** Progressive-disclosure menu model driven by the action selector. */
export function buildTitleControlMenuModel(ctx: TitleControlContext): TitleControlMenuModel {
  const actions = buildTitleControlActions(ctx);
  const groups = GROUP_ORDER.map((id) => ({
    id,
    label: GROUP_LABELS[id],
    disclosed: id === "primary",
    // What can't be done now is left out: a menu is for choosing.
    actions: actions.filter((action) => action.group === id && action.enabled),
  })).filter((group) => group.actions.length > 0);

  return {
    title: ctx.titleName || "This title",
    subtitle: ctx.providerName ? `Source: ${ctx.providerName}` : "",
    groups,
    ...(ctx.posterUrl ? { posterUrl: ctx.posterUrl } : {}),
  };
}

export type TitleControlMenuOption<T> = {
  readonly value: T;
  /** Stable row identity consumed by destructive confirmation in ListShell. */
  readonly id?: string;
  readonly label: string;
  readonly detail?: string;
  readonly shortcut?: string;
  readonly disabled?: boolean;
  /** Carried per-option because the preview pane reads it off the selected row. */
  readonly previewImageUrl?: string;
  /** Discards data or resets state; the surface renders it in a warning tone. */
  readonly destructive?: boolean;
};

export type TitleControlMenuExpandToken =
  | "__expand-providers-data__"
  | "__expand-this-title__"
  | "__collapse-providers-data__"
  | "__collapse-this-title__";

export function titleControlMenuOptions(
  model: TitleControlMenuModel,
  expanded: ReadonlySet<TitleControlMenuGroupId>,
): readonly TitleControlMenuOption<TitleControlAction["id"] | TitleControlMenuExpandToken>[] {
  const options: TitleControlMenuOption<TitleControlAction["id"] | TitleControlMenuExpandToken>[] =
    [];

  for (const group of model.groups) {
    const showActions = group.disclosed || expanded.has(group.id);
    if (!showActions) {
      options.push({
        value:
          group.id === "providers-data" ? "__expand-providers-data__" : "__expand-this-title__",
        label: `▸ ${group.label}`,
        detail: `${group.actions.length} more`,
      });
      continue;
    }

    if (!group.disclosed) {
      options.push({
        value:
          group.id === "providers-data" ? "__collapse-providers-data__" : "__collapse-this-title__",
        label: `▾ ${group.label}`,
      });
    }

    for (const action of group.actions) {
      options.push({
        value: action.id,
        id: action.id,
        label: action.label,
        detail: action.detail,
        shortcut: action.shortcut,
        ...(action.destructive ? { destructive: true } : {}),
      });
    }
  }

  // The preview pane reads the poster off the selected row, so every row has to
  // carry it — including the group expand/collapse rows, otherwise the poster
  // blinks out whenever the cursor lands on one.
  if (!model.posterUrl) return options;
  return options.map((option) => ({ ...option, previewImageUrl: model.posterUrl }));
}

export function applyTitleControlMenuExpand(
  token: TitleControlMenuExpandToken,
  expanded: ReadonlySet<TitleControlMenuGroupId>,
): ReadonlySet<TitleControlMenuGroupId> {
  const next = new Set(expanded);
  switch (token) {
    case "__expand-providers-data__":
      next.add("providers-data");
      return next;
    case "__expand-this-title__":
      next.add("this-title");
      return next;
    case "__collapse-providers-data__":
      next.delete("providers-data");
      return next;
    case "__collapse-this-title__":
      next.delete("this-title");
      return next;
  }
}

export function isTitleControlMenuExpandToken(value: string): value is TitleControlMenuExpandToken {
  return (
    value === "__expand-providers-data__" ||
    value === "__expand-this-title__" ||
    value === "__collapse-providers-data__" ||
    value === "__collapse-this-title__"
  );
}
