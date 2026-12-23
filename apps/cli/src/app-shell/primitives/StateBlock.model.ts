import type { ActionRowModel } from "./ActionList.model";

export type StateBlockKind = "loading" | "empty" | "info" | "success" | "error";
export type StateBlockModel = {
  readonly kind: StateBlockKind;
  readonly title: string;
  readonly detail?: string;
  readonly actions?: readonly ActionRowModel[];
  /** Suppress the companion voice line (e.g. when sibling rows are shown below). */
  readonly suppressCompanion?: boolean;
};
