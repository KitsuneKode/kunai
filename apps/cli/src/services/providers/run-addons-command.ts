import type { Readable } from "node:stream";

import { ADDONS_SUBCOMMANDS } from "@/cli-args";
import {
  addStremioAddon,
  cleanStremioAddonName,
  enableStremioAddons,
  findInstalledStremioAddon,
  readInstalledStremioAddons,
  STREMIO_ADDONS_DISABLED,
  STREMIO_ADDONS_RISK_WARNING,
  stremioAddonsEnabled,
  removeStremioAddonFromConfig,
  stremioAddonReferenceSlice,
  type InstalledStremioAddon,
  type StremioAddonReferenceSlice,
  type StremioAddonsConsent,
} from "@/domain/provider/stremio-addons";
import {
  describeManifestResources,
  fetchStremioManifest,
  inspectStremioAddonManifest,
  parsePastedStremioAddonUrl,
  scrubStremioAddonText,
  stremioAddonDisplayLabel,
  toDisplayText,
  type StremioAddonManifestInspection,
  type StremioManifest,
} from "@kunai/providers/stremio-addon";
import type { ProviderRuntimeContext } from "@kunai/types";
import { ProviderHttpError } from "@kunai/types";

/** The part of the config service this command reads and writes. */
export interface AddonsConfigPort extends StremioAddonReferenceSlice, StremioAddonsConsent {
  readStremioAddonsConsent(): StremioAddonsConsent;
  update(partial: Partial<StremioAddonReferenceSlice & StremioAddonsConsent>): Promise<void>;
  save(): Promise<void>;
  flushPending(): Promise<void>;
}

interface ConsentTerminal {
  readonly stdin: Readable & { readonly isTTY?: boolean };
  readonly stdout: { readonly isTTY?: boolean };
  readonly stderr: NodeJS.WritableStream & { readonly isTTY?: boolean };
}

export interface RunAddonsCommandOptions {
  /** Absent or `undefined` means `list`. */
  readonly subcommand?: string | undefined;
  /** `add`: the manifest URL. `remove`/`check`: a number from `list`, an id, a host or a name. */
  readonly target?: string | undefined;
  /** `add` only: read the manifest URL from standard input instead of the positional. */
  readonly stdin?: boolean;
  /** Overrides the stdin read. Defaults to one bounded line of process stdin. */
  readonly readInput?: () => Promise<string>;
  /**
   * `enable` only: accept the addon risk warning without a TTY prompt. An
   * explicit opt-in — a non-interactive enable that cannot ask must carry it.
   */
  readonly acceptRisk?: boolean;
  /** Test override for an interactive confirmation. */
  readonly confirmEnable?: () => Promise<boolean>;
  /** Test override for confirming whether to keep an inspected addon. */
  readonly confirmKeep?: (
    summary: string,
    inspection: StremioAddonManifestInspection,
  ) => Promise<boolean>;
  /** Defaults to the process terminal streams. */
  readonly consentTerminal?: ConsentTerminal;
  /** Where the risk warning goes. Defaults to stderr so `--json` stdout stays one object. */
  readonly writeWarning?: (text: string) => void;
  readonly json?: boolean;
  readonly write?: (text: string) => void;
  /** Defaults to the user's real config, opened the way startup opens it. */
  readonly openConfig?: () => Promise<AddonsConfigPort>;
  /** How addons are reached. Defaults to the guarded platform fetch. */
  readonly context?: ProviderRuntimeContext;
}

interface AddonSummary {
  readonly number: number;
  readonly id: string;
  readonly name: string;
  readonly host: string;
  /** Present only while the experimental feature is off — `"disabled"` with the reason. */
  readonly status?: "disabled";
  readonly reason?: string;
}

/** What may be printed about an addon. The URL is not part of it: its path can hold a token. */
function summarize(addon: InstalledStremioAddon, index: number, enabled: boolean): AddonSummary {
  return {
    number: index + 1,
    id: addon.providerId,
    name: addon.displayName,
    host: addon.host,
    ...(enabled ? null : { status: "disabled" as const, reason: STREMIO_ADDONS_DISABLED }),
  };
}

/** Which of the two things Kunai plays an addon can be asked for. */
interface AddonUsability {
  readonly movie: boolean;
  readonly series: boolean;
  /** Why the addon cannot be used at all; `null` when it can. */
  readonly reason: string | null;
}

/** One addon's line in `kunai addons check`. */
interface AddonCheckReport extends AddonSummary {
  readonly reachable: boolean;
  readonly usable: boolean;
  readonly manifestName: string | null;
  readonly version: string | null;
  readonly movie: boolean;
  readonly series: boolean;
  readonly streamTypes: readonly string[];
  readonly problem: string | null;
}

/**
 * Everything `--json` may print, before `schemaVersion` is added. Every form
 * carries `ok` and `error`; the rest depends on the action.
 */
type AddonsCommandOutput =
  | { readonly ok: false; readonly error: string }
  | {
      readonly ok: true;
      readonly error: null;
      readonly experimentalStremioAddons: boolean;
      readonly addons: readonly AddonSummary[];
    }
  | {
      readonly ok: true;
      readonly error: null;
      readonly experimentalStremioAddons: boolean;
      readonly changed: boolean;
    }
  | {
      readonly ok: true;
      readonly error: null;
      readonly added: boolean;
      readonly addon: AddonSummary;
      readonly movie: boolean;
      readonly series: boolean;
      readonly summary?: string;
    }
  | {
      readonly ok: true;
      readonly error: null;
      readonly removed: AddonSummary;
      readonly appliesAfterRestart: true;
    }
  | {
      readonly ok: boolean;
      readonly error: string | null;
      readonly addons: readonly AddonCheckReport[];
    };

/**
 * Whether Kunai can ask this addon for the two things it plays. An addon that
 * only lists catalogs, or only answers ids Kunai cannot map to, would sit in
 * the provider order and never return a stream.
 */
function describeUsability(
  manifest: StremioManifest,
  addon: Pick<InstalledStremioAddon, "host" | "manifestUrl">,
): AddonUsability {
  const inspected = inspectStremioAddonManifest(manifest, addon);
  return {
    movie: inspected.movie,
    series: inspected.series,
    reason: inspected.unusableReason,
  };
}

/** Bounded stdin read for `add --stdin`: the first line only, capped. */
const STDIN_URL_MAX_BYTES = 4096;

/**
 * One line of standard input. Byte-bounded before decoding so a stream with no
 * newline cannot grow the buffer without limit, the line ends at the first
 * LF byte, and an overlong line is refused rather than truncated into a
 * different URL; the input is never written to output — it can hold the
 * addon's token.
 */
export async function readAddonInputLine(
  input: AsyncIterable<Uint8Array> = process.stdin,
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const end = bytes.indexOf(10);
    const prefix = end >= 0 ? bytes.subarray(0, end) : bytes;
    total += prefix.length;
    if (total > STDIN_URL_MAX_BYTES) {
      throw new Error("addon stdin line exceeded byte limit");
    }
    chunks.push(prefix);
    if (end >= 0) break;
  }
  return Buffer.concat(chunks).toString("utf8");
}

const readAddonInput = () => readAddonInputLine();

/** Errors the addon client builds are already URL-free; anything else is not trusted to be. */
function errorMessage(cause: unknown): string {
  return cause instanceof ProviderHttpError ? cause.message : "the addon could not be reached";
}

async function promptAcceptAddonsRisk(
  input: Readable,
  output: NodeJS.WritableStream,
): Promise<boolean> {
  const { createInterface } = await import("node:readline");
  if (input.readableEnded || input.destroyed) return false;
  // One cooked line is enough. Do not switch stdin to raw mode on Windows.
  const rl = createInterface({ input, output, terminal: false });
  const result = new Promise<boolean>((resolve) => {
    const decline = () => resolve(false);
    input.once("close", decline);
    rl.once("close", () => {
      input.off("close", decline);
      decline();
    });
    rl.once("error", decline);
    rl.question("Enable Stremio addons? [y/N] ", (answer) => {
      const normalized = answer.trim().toLowerCase();
      resolve(!input.readableEnded && (normalized === "y" || normalized === "yes"));
    });
  });
  try {
    return await result;
  } finally {
    rl.close();
  }
}

async function promptKeepAddon(
  input: Readable,
  output: NodeJS.WritableStream,
  defaultYes: boolean,
): Promise<boolean> {
  const { createInterface } = await import("node:readline");
  if (input.readableEnded || input.destroyed) return false;
  const rl = createInterface({ input, output, terminal: false });
  const result = new Promise<boolean>((resolve) => {
    const decline = () => resolve(false);
    input.once("close", decline);
    rl.once("close", () => {
      input.off("close", decline);
      decline();
    });
    rl.once("error", decline);
    const prompt = defaultYes ? "Keep this source? [Y/n] " : "Keep this source anyway? [y/N] ";
    rl.question(prompt, (answer) => {
      if (input.readableEnded) return resolve(false);
      const normalized = answer.trim().toLowerCase();
      if (!normalized) return resolve(defaultYes);
      resolve(normalized === "y" || normalized === "yes");
    });
  });
  try {
    return await result;
  } finally {
    rl.close();
  }
}

export async function runAddonsCommand(options: RunAddonsCommandOptions): Promise<number> {
  const write = options.write ?? ((text: string) => process.stdout.write(text));
  const action = options.subcommand ?? "list";
  const json = Boolean(options.json);
  const context: ProviderRuntimeContext = options.context ?? {
    now: () => new Date().toISOString(),
  };
  const emit = (payload: AddonsCommandOutput, text: string): void => {
    write(json ? `${JSON.stringify({ schemaVersion: 1, ...payload }, null, 2)}\n` : `${text}\n`);
  };
  const fail = (code: 1 | 2, reason: string): number => {
    // The action is caller input and can be a pasted URL holding a token —
    // the reason is fixed text, the subcommand is never echoed back.
    emit({ ok: false, error: reason }, `kunai addons: ${reason}`);
    return code;
  };

  if (!ADDONS_SUBCOMMANDS.some((known) => known === action)) {
    return fail(2, `unknown action. Use one of: ${ADDONS_SUBCOMMANDS.join(", ")}.`);
  }
  if (options.stdin && action !== "add") {
    return fail(2, "--stdin is only for `kunai addons add`.");
  }
  // --accept-risk is the non-interactive form of the enable confirmation; it
  // cannot be used to smuggle an opt-in into any other action.
  if (options.acceptRisk && action !== "enable") {
    return fail(2, "--accept-risk is only for `kunai addons enable`.");
  }
  if ((action === "enable" || action === "disable") && options.target) {
    return fail(2, `\`kunai addons ${action}\` takes no addon.`);
  }

  const openConfig =
    options.openConfig ??
    (async () => {
      const { openStandaloneConfig } = await import("@/services/persistence/standalone-config");
      return openStandaloneConfig();
    });
  const config = await openConfig();
  const installed = readInstalledStremioAddons(config.stremioAddons);
  const enabled = stremioAddonsEnabled(config);
  const writeWarning = options.writeWarning ?? ((text: string) => process.stderr.write(text));
  // Check output first so redirected commands never open stdin for a prompt.
  const terminal = options.consentTerminal ?? process;
  const confirmEnable =
    options.confirmEnable ??
    (terminal.stdout.isTTY && terminal.stderr.isTTY && terminal.stdin.isTTY
      ? () => promptAcceptAddonsRisk(terminal.stdin, terminal.stderr)
      : undefined);
  // The risk text is shown exactly once ever — while no acknowledgement is on
  // file — whether the enable comes from --accept-risk or the prompt.
  const showRiskWarningOnce = () => {
    if (!config.stremioAddonsRiskAcknowledgedAt) {
      writeWarning(`${STREMIO_ADDONS_RISK_WARNING}\n`);
    }
  };
  const now = () => new Date().toISOString();

  if (action === "enable") {
    if (enabled) {
      emit(
        { ok: true, error: null, experimentalStremioAddons: true, changed: false },
        "Stremio addons are already on.",
      );
      return 0;
    }
    if (options.acceptRisk) {
      showRiskWarningOnce();
    } else if (confirmEnable) {
      showRiskWarningOnce();
      if (!(await confirmEnable())) {
        return fail(1, "Stremio addons stayed off — nothing changed.");
      }
    } else {
      return fail(
        1,
        "enabling needs a terminal to confirm the risk, or --accept-risk to accept it non-interactively.",
      );
    }
    await config.update(enableStremioAddons(config, now()));
    await config.save();
    await config.flushPending();
    if (!stremioAddonsEnabled(config.readStremioAddonsConsent())) {
      return fail(1, "could not save addon consent to the active config.");
    }
    emit(
      { ok: true, error: null, experimentalStremioAddons: true, changed: true },
      "Stremio addons enabled. Restart any running Kunai session that started with addons off; already loaded addons can be used at the next resolve.",
    );
    return 0;
  }

  if (action === "disable") {
    if (!enabled) {
      emit(
        { ok: true, error: null, experimentalStremioAddons: false, changed: false },
        "Stremio addons are already off.",
      );
      return 0;
    }
    // Only the flag is patched: the acknowledgement and the installed list
    // survive, so a re-enable does not re-ask and nothing is forgotten.
    await config.update({ experimentalStremioAddons: false });
    await config.save();
    await config.flushPending();
    emit(
      { ok: true, error: null, experimentalStremioAddons: false, changed: true },
      "Stremio addons disabled. They stop being asked at the next resolve; your installed addons stay listed.",
    );
    return 0;
  }

  if (action === "list") {
    const addons = installed.map((addon, index) => summarize(addon, index, enabled));
    emit(
      { ok: true, error: null, experimentalStremioAddons: enabled, addons },
      addons.length === 0
        ? enabled
          ? "No Stremio addons installed. Add one with: kunai addons add <manifest-url>"
          : "Stremio addons are off (experimental). Enable with: kunai addons enable — then add one with: kunai addons add <manifest-url>"
        : [
            "Stremio addons (movies and series):",
            ...addons.map(
              (addon) =>
                `  ${addon.number}. ${addon.name}  ${addon.host}  ${addon.id}${enabled ? "" : `  ${STREMIO_ADDONS_DISABLED}`}`,
            ),
            "",
            ...(enabled
              ? []
              : ["Experimental addons are off — turn them on with: kunai addons enable"]),
            "Order and switches: Settings → Sources. Remove with: kunai addons remove <number>",
          ].join("\n"),
    );
    return 0;
  }

  if (action === "add") {
    if (options.stdin && options.target) {
      return fail(2, "use either --stdin or a manifest URL, not both.");
    }
    // Opt-in gating happens before the URL is read at all: a non-interactive
    // add while addons are off never touches stdin or the network. When the
    // user confirms, consent is held back until the manifest validates, so a
    // bad addon cannot leave the feature switched on.
    let grantConsent = false;
    if (!enabled) {
      if (!confirmEnable) {
        return fail(
          1,
          "Run `kunai addons enable` first (use `--accept-risk` if running non-interactively).",
        );
      }
      showRiskWarningOnce();
      if (!(await confirmEnable())) {
        return fail(1, "Stremio addons stayed off — nothing was added.");
      }
      grantConsent = true;
    }
    let target = options.target;
    if (options.stdin) {
      try {
        target = await (options.readInput ?? readAddonInput)();
      } catch {
        return fail(1, "the manifest URL could not be read from standard input.");
      }
    }
    if (!target) return fail(2, "missing the addon's manifest URL.");
    const parsed = parsePastedStremioAddonUrl(target);
    if (!parsed.ok) return fail(2, parsed.reason);

    // The manifest is read before anything is stored: an address that is not
    // a Stremio addon, or one Kunai could never get a stream from, is inspected
    // here instead of sitting in the source order silently doing nothing.
    let manifest: StremioManifest;
    try {
      manifest = await fetchStremioManifest(parsed.addon, { context });
    } catch (error) {
      return fail(1, `${errorMessage(error)}. Nothing was added.`);
    }
    const inspection = inspectStremioAddonManifest(manifest, parsed.addon);
    const isInteractiveTty =
      !json &&
      !options.stdin &&
      (Boolean(options.consentTerminal) || !options.write) &&
      Boolean(terminal.stdout.isTTY && terminal.stderr.isTTY && terminal.stdin.isTTY);
    const confirmKeep =
      options.confirmKeep ??
      (isInteractiveTty
        ? (_summary: string, info: StremioAddonManifestInspection) =>
            promptKeepAddon(terminal.stdin, terminal.stderr, info.kind === "playable")
        : undefined);

    if (confirmKeep) {
      writeWarning(`${inspection.summary}\n`);
      if (!(await confirmKeep(inspection.summary, inspection))) {
        return fail(1, "Nothing was kept.");
      }
      if (inspection.kind === "needs-configuration" && inspection.unusableReason) {
        return fail(
          1,
          `"${inspection.displayName}" cannot be used: ${inspection.unusableReason}. Nothing was added.`,
        );
      }
    } else if (inspection.unusableReason) {
      // Non-interactive callers refuse unusable addons cleanly without saving.
      const shown =
        cleanStremioAddonName(manifest.name, parsed.addon.manifestUrl) ??
        stremioAddonDisplayLabel(parsed.addon);
      return fail(1, `"${shown}" cannot be used: ${inspection.unusableReason}. Nothing was added.`);
    }

    const result = addStremioAddon(config.stremioAddons, parsed.addon.manifestUrl, manifest.name);
    if (!result.ok) return fail(1, result.reason);
    await config.update({
      stremioAddons: result.entries,
      ...(grantConsent ? enableStremioAddons(config, now()) : null),
    });
    await config.save();
    await config.flushPending();
    if (grantConsent && !stremioAddonsEnabled(config.readStremioAddonsConsent())) {
      return fail(1, "could not save addon consent to the active config.");
    }

    emit(
      {
        ok: true,
        error: null,
        added: result.added,
        addon: summarize(
          result.addon,
          readInstalledStremioAddons(result.entries).findIndex(
            (entry) => entry.providerId === result.addon.providerId,
          ),
          true,
        ),
        movie: inspection.movie,
        series: inspection.series,
        summary: inspection.summary,
      },
      result.added
        ? [
            `Added ${inspection.summary}.`,
            "Change its place in the order, or switch it off, in Settings → Sources.",
          ].join("\n")
        : `"${result.addon.displayName}" (${result.addon.host}) is already installed.`,
    );
    return 0;
  }

  const targeted = options.target
    ? findInstalledStremioAddon(installed, options.target)
    : undefined;
  if (targeted === "ambiguous") {
    return fail(2, "more than one addon matches; use its number from `kunai addons list`.");
  }
  if (options.target && !targeted) {
    return fail(1, "no installed addon matches; see `kunai addons list`.");
  }

  if (action === "remove") {
    if (!targeted) return fail(2, "say which addon: a number from `kunai addons list`.");
    await config.update(
      stremioAddonReferenceSlice(removeStremioAddonFromConfig(config, targeted.providerId)),
    );
    await config.save();
    await config.flushPending();
    emit(
      {
        ok: true,
        error: null,
        removed: summarize(targeted, installed.indexOf(targeted), enabled),
        appliesAfterRestart: true,
      },
      `Removed "${targeted.displayName}" (${targeted.host}). Already-running Kunai sessions stop using it after restart.`,
    );
    return 0;
  }

  // check
  const subjects = targeted ? [targeted] : installed;
  if (subjects.length === 0) {
    emit({ ok: true, error: null, addons: [] }, "No Stremio addons installed.");
    return 0;
  }
  // While the experimental feature is off the check reports the real state —
  // disabled — without ever touching the network, and still exits nonzero.
  if (!enabled) {
    const reports: AddonCheckReport[] = subjects.map((addon) => ({
      ...summarize(addon, installed.indexOf(addon), false),
      reachable: false,
      usable: false,
      manifestName: null,
      version: null,
      movie: false,
      series: false,
      streamTypes: [],
      problem: STREMIO_ADDONS_DISABLED,
    }));
    emit(
      { ok: false, error: "addons are disabled", addons: reports },
      [
        "Stremio addons are disabled (experimental addons are off).",
        ...reports.map(
          (report) => `  ${report.number}. ${report.name}  ${report.host}  ${report.problem}`,
        ),
        "Turn them on with: kunai addons enable",
      ].join("\n"),
    );
    return 1;
  }
  const reports = await Promise.all(
    subjects.map(async (addon): Promise<AddonCheckReport> => {
      const summary = summarize(addon, installed.indexOf(addon), true);
      try {
        const manifest = await fetchStremioManifest(addon, { context });
        const usability = describeUsability(manifest, addon);
        const resources = describeManifestResources(manifest);
        return {
          ...summary,
          reachable: true,
          usable: usability.reason === null,
          manifestName: cleanStremioAddonName(manifest.name, addon.manifestUrl) ?? null,
          version:
            toDisplayText(scrubStremioAddonText(manifest.version, addon.manifestUrl), 32) ?? null,
          movie: usability.movie,
          series: usability.series,
          streamTypes: resources.streamTypes,
          problem: usability.reason,
        };
      } catch (error) {
        return {
          ...summary,
          reachable: false,
          usable: false,
          manifestName: null,
          version: null,
          movie: false,
          series: false,
          streamTypes: [],
          problem: errorMessage(error),
        };
      }
    }),
  );
  const ok = reports.every((report) => report.usable);
  emit(
    { ok, error: ok ? null : "one or more addons cannot be used", addons: reports },
    reports
      .map((report) =>
        report.usable
          ? `  ${report.number}. ${report.name}  ${report.host}  ok — ${[
              report.movie ? "movies" : null,
              report.series ? "series" : null,
            ]
              .filter(Boolean)
              .join(" and ")}${report.version ? `, v${report.version}` : ""}`
          : `  ${report.number}. ${report.name}  ${report.host}  problem — ${report.problem}`,
      )
      .join("\n"),
  );
  return ok ? 0 : 1;
}
