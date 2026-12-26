import type { Container } from "@/container";
import type { KitsuneConfig } from "@/services/persistence/ConfigService";
import type { PresenceSnapshot } from "@/services/presence/PresenceService";
import type { SyncAuthAvailability } from "@/services/sync/auth-contract";
import type { SyncAdapter } from "@/services/sync/SyncAdapter";
import type { SyncStatus } from "@/services/sync/SyncService";

import type { ShellPickerOption } from "../types";
import type { SectionLayout } from "./layouts";

export type SettingGate = {
  readonly env?: string;
  readonly tuningKey?: string;
  readonly predicate?: (config: KitsuneConfig) => boolean;
};

export type SettingsRegistryContext = {
  /** Config as it was persisted when this context was built, before pending edits. */
  readonly persistedConfig?: KitsuneConfig;
  readonly config: KitsuneConfig;
  readonly presenceSnapshot: PresenceSnapshot | null;
  readonly seriesProviderOptions: readonly ShellPickerOption<string>[];
  readonly animeProviderOptions: readonly ShellPickerOption<string>[];
  readonly youtubeProviderOptions: readonly ShellPickerOption<string>[];
  /**
   * A typed projection, not a door into the service. Settings decides what to
   * offer from declared capabilities and resolved auth availability only — never
   * from `process.env`, a credential literal, or adapter internals.
   */
  readonly sync: {
    readonly adapters: readonly SyncAdapter[];
    readonly authAvailability: SyncAuthAvailability;
    readonly status: SyncStatus;
  };
  readonly container: Container;
};

export type EnumOption = {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
};

export type SettingActionOptions = {
  readonly signal: AbortSignal;
  readonly onStatus: (message: string | null) => void;
};

export type SettingEffectTiming = "immediate" | "next-playback" | "next-launch";

type SettingRowMetadata = {
  readonly configKeys?: readonly (keyof KitsuneConfig)[];
};

type PersistedSettingRowMetadata = {
  /** When a committed change becomes visible in the behavior that reads it. */
  readonly effectTiming: SettingEffectTiming;
  /** Top-level persisted config keys this row writes, including nested-object owners. */
  readonly configKeys: readonly (keyof KitsuneConfig)[];
};

export type TextSettingInspectResult =
  | {
      readonly ok: true;
      /** One-line description shown before asking the user to keep or discard. */
      readonly summary: string;
      readonly canonicalValue: string;
      readonly displayName?: string;
      readonly defaultKeep: boolean;
    }
  | { readonly ok: false; readonly reason: string };

export type SettingRowDef = SettingRowMetadata &
  (
    | {
        readonly kind: "section";
        readonly id: string;
        readonly label: string;
        /** Compact label used in the tab strip when full section names exceed width. */
        readonly tabLabel?: string;
        readonly detail?: string;
        readonly layout?: SectionLayout;
      }
    | {
        readonly kind: "subheading";
        readonly id: string;
        readonly label: string;
        readonly detail?: string;
        readonly tone?: "danger";
        readonly gate?: SettingGate;
      }
    | (PersistedSettingRowMetadata & {
        readonly kind: "boolean";
        readonly id: string;
        readonly label: string;
        readonly detail?: string;
        readonly read: (config: KitsuneConfig) => boolean;
        readonly write: (config: KitsuneConfig, value: boolean) => KitsuneConfig;
        readonly envOverride?: string;
        readonly gate?: SettingGate;
      })
    | (PersistedSettingRowMetadata & {
        readonly kind: "enum";
        readonly id: string;
        readonly label: string;
        readonly detail?: string;
        readonly options: readonly EnumOption[];
        readonly read: (config: KitsuneConfig) => string;
        readonly write: (config: KitsuneConfig, value: string) => KitsuneConfig;
        readonly presentation?: "segment" | "submenu";
        readonly gate?: SettingGate;
      })
    | (PersistedSettingRowMetadata & {
        readonly kind: "text";
        readonly id: string;
        readonly label: string;
        readonly detail?: string;
        readonly sensitive?: boolean;
        readonly placeholder: string;
        readonly read: (config: KitsuneConfig) => string;
        /**
         * For a row that adds to a list instead of holding one value: what to
         * show beside the label, in place of "configured" / "not set".
         */
        readonly summarize?: (config: KitsuneConfig) => string;
        readonly apply: (
          config: KitsuneConfig,
          value: string,
          displayName?: string,
        ) => KitsuneConfig;
        readonly validate: (value: string) => string | null;
        /** Optional async check + confirmation before persisting a pasted value. */
        readonly inspect?: (
          value: string,
          ctx: SettingsRegistryContext,
          signal: AbortSignal,
        ) => Promise<TextSettingInspectResult>;
        readonly envOverride?: string;
        readonly gate?: SettingGate;
      })
    | (PersistedSettingRowMetadata & {
        readonly kind: "submenu";
        readonly id: string;
        readonly label: string;
        readonly detail?: string;
        readonly summarize: (config: KitsuneConfig) => string;
        /**
         * Replaces `summarize` as the submenu's subtitle line — for rows whose
         * context line is guidance, not state (Ink wraps it; keep it out of
         * per-choice details, which truncate).
         */
        readonly subtitle?: (config: KitsuneConfig) => string;
        readonly buildChoices: (
          ctx: SettingsRegistryContext,
        ) => readonly ShellPickerOption<string>[];
        readonly onPick: (
          config: KitsuneConfig,
          value: string,
          ctx: SettingsRegistryContext,
        ) => KitsuneConfig | { readonly next: KitsuneConfig; readonly stay: true };
        readonly gate?: SettingGate;
      })
    | (PersistedSettingRowMetadata & {
        readonly kind: "reorder";
        readonly id: string;
        readonly label: string;
        readonly detail?: string;
        readonly resolveOrder: (config: KitsuneConfig) => readonly string[];
        readonly applyOrder: (config: KitsuneConfig, order: readonly string[]) => KitsuneConfig;
        readonly providerOptions: (
          ctx: SettingsRegistryContext,
        ) => readonly ShellPickerOption<string>[];
        readonly gate?: SettingGate;
      })
    | {
        readonly kind: "action";
        readonly id: string;
        readonly label: string;
        readonly detail?: string;
        readonly tone?: "danger";
        readonly cancellable?: boolean;
        readonly run: (
          ctx: SettingsRegistryContext,
          options?: SettingActionOptions,
        ) => Promise<string | void>;
        readonly gate?: SettingGate;
      }
    | {
        readonly kind: "status";
        readonly id: string;
        readonly label: string;
        readonly detail?: string;
        readonly tone?: "success" | "warning" | "info" | "error";
        readonly gate?: SettingGate;
      }
  );

export type SettingsTextConfirm = {
  readonly summary: string;
  readonly canonicalValue: string;
  readonly displayName?: string;
  readonly defaultKeep: boolean;
  readonly choiceIndex: number;
};

export type SettingsInputMode =
  | { readonly active: false }
  | {
      readonly active: true;
      readonly settingId: string;
      readonly buffer: string;
      readonly seed: string;
      readonly checking?: boolean;
      readonly confirm?: SettingsTextConfirm;
    };

export type SettingsUiState = {
  readonly draft: KitsuneConfig;
  readonly snapshot: KitsuneConfig;
  readonly submenuId: string | null;
  readonly parentIndex: number;
  readonly inputMode: SettingsInputMode;
  readonly searchQuery: string;
  readonly searchFocused: boolean;
  readonly activeSectionIndex: number;
  readonly selectedIndex: number;
  readonly error: string | null;
  readonly busy: boolean;
  readonly activeActionId: string | null;
  /**
   * Bumped when an action completes. Actions can change state the draft cannot
   * see — connecting a tracker moves adapter state, not config — so this is
   * what re-derives the registry context.
   */
  readonly revision: number;
};

export type BuiltSettingsRow = {
  readonly def: SettingRowDef;
  readonly detail?: string;
  readonly valueSummary: string;
  readonly disabledReason?: string;
};

export type BuiltSettingsPage = {
  readonly rows: readonly BuiltSettingsRow[];
  readonly rowById: ReadonlyMap<string, BuiltSettingsRow>;
  readonly defById: ReadonlyMap<string, SettingRowDef>;
};
