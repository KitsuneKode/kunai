import type { ContextualTipMoment } from "@/domain/session/contextual-tips";

import { ACTION_COMMANDS, type RowCommand } from "../stage/browse-row-command";
import type { HomeCard, HomePosition } from "../stage/home-shelves";
import type { DetailsActionId } from "../stage/stage-details";
import type { TitlePageTarget } from "../stage/use-title-page";
import type { BrowseShellOption, HiddenTitlesControl, ShellAction } from "../types";

export function createBrowseRowActionHandlers<T>(input: {
  readonly onHome: boolean;
  readonly homeAt: HomePosition;
  readonly homeCard: HomeCard | undefined;
  readonly focusCard: HomeCard | undefined;
  readonly queuedHere: boolean;
  readonly detailsOpen: boolean;
  readonly setHomePosition: (pos: HomePosition) => void;
  readonly openDetails: (option: BrowseShellOption<T>, card?: HomeCard) => void;
  readonly closeDetails: () => void;
  readonly onResolve: (action: ShellAction, value?: T) => void;
  readonly onSubmit: (value: T) => void;
  readonly onOpenLink?: (url: string) => void;
  readonly onQueueSelected?: (value: T, entryId?: string) => Promise<string | void> | string | void;
  readonly onWatchlistSelected?: (value: T) => Promise<string | void> | string | void;
  readonly onFavoriteSelected?: (value: T) => Promise<string | void> | string | void;
  readonly onFollowSelected?: (value: T) => Promise<void> | void;
  readonly hiddenTitles?: HiddenTitlesControl<T>;
  readonly onTipMoment?: (moment: ContextualTipMoment) => void;
  readonly runMutationWithFeedback: (
    operation: () => Promise<string | void> | string | void,
    successMessage: string,
    failurePrefix: string,
  ) => void;
  readonly flashActionFeedback: (message: string) => void;
  readonly bumpFavoriteTick: () => void;
  readonly runHomeCard: (card: HomeCard) => void;
}) {
  const runRowCommand = (command: RowCommand, target: BrowseShellOption<T>): boolean => {
    const { value } = target;
    const name = target.previewTitle ?? target.label;
    switch (command) {
      case "details":
        input.openDetails(target, input.onHome ? input.homeCard : undefined);
        return true;
      case "menu":
        input.onResolve("menu", input.focusCard?.id === "continue" ? undefined : value);
        return true;
      case "download":
        input.onResolve("download", value);
        return true;
      case "playlist-add": {
        if (!input.onQueueSelected) return false;
        if (input.onHome) input.setHomePosition(input.homeAt);
        const queued = input.focusCard?.run;
        const onQueue = input.onQueueSelected;
        input.runMutationWithFeedback(
          () => onQueue(value, queued?.kind === "queued" ? queued.entryId : undefined),
          input.queuedHere ? `Removed ${name} from Queue` : `Queued ${name}`,
          "Could not update Queue",
        );
        return true;
      }
      case "bookmark": {
        if (!input.onWatchlistSelected) return false;
        const onWatchlist = input.onWatchlistSelected;
        input.runMutationWithFeedback(() => onWatchlist(value), `Saved ${name}`, "Could not save");
        input.onTipMoment?.("title-saved");
        return true;
      }
      case "favorite": {
        if (!input.onFavoriteSelected) return false;
        const onFavorite = input.onFavoriteSelected;
        input.runMutationWithFeedback(
          async () => {
            const note = await onFavorite(value);
            input.bumpFavoriteTick();
            return note;
          },
          `Updated favorites for ${name}`,
          "Could not update favorites",
        );
        return true;
      }
      case "not-interested":
        if (!input.hiddenTitles) return false;
        if (input.detailsOpen) input.closeDetails();
        input.flashActionFeedback(input.hiddenTitles.toggle(value));
        return true;
      case "follow": {
        if (!input.onFollowSelected) return false;
        const onFollow = input.onFollowSelected;
        input.runMutationWithFeedback(
          () => onFollow(value),
          `Following ${name}`,
          "Could not follow",
        );
        return true;
      }
    }
  };

  const runDetailsAction = (id: DetailsActionId, { option, card, sheet }: TitlePageTarget<T>) => {
    if (id === "play") {
      if (card) input.runHomeCard(card);
      else input.onSubmit(option.value);
    } else if (id === "page") {
      sheet.links.items.slice(0, 1).forEach((link) => input.onOpenLink?.(link.url));
    } else if (id !== "trailer") {
      runRowCommand(ACTION_COMMANDS[id], option);
    }
  };

  return { runRowCommand, runDetailsAction };
}
