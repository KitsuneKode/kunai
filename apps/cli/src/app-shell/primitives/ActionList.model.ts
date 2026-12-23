export type ActionRowTone = "normal" | "success" | "warning" | "danger" | "muted";

export type ActionRowModel = {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly shortcut?: string;
  readonly tone?: ActionRowTone;
  readonly disabledReason?: string;
};
