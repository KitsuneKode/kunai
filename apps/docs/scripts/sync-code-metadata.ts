import fs from "node:fs";
import path from "node:path";

import { publicShortcutMetadata } from "../../cli/src/app-shell/keybindings.ts";
import { extractArray, extractBoolean, extractString } from "../lib/manifest-parsing";
import {
  computeCliSourceFingerprint,
  computeDocsContentFingerprint,
  computeFeatureStatusRevision,
  resolveCliSourceRevision,
} from "../lib/metadata-fingerprints";
import { formatGeneratedFile } from "./format-generated-file";

const ROOT_DIR = path.resolve(__dirname, "../../..");
const DOCS_LIB_DIR = path.join(ROOT_DIR, "apps/docs/lib");

type ProviderMetadata = {
  readonly id: string;
  readonly displayName: string;
  readonly description: string;
  readonly domain: string;
  readonly recommended: boolean;
  readonly mediaKinds: readonly string[];
  readonly capabilities: readonly string[];
  readonly notes: readonly string[];
};

type CommandMetadata = {
  readonly id: string;
  readonly label: string;
  readonly aliases: readonly string[];
  readonly description: string;
};

type CliOptionMetadata = {
  readonly short: string;
  readonly long: string;
  readonly description: string;
};

const PROVIDER_MODULE_DIR: Record<string, string> = {
  vidlinkProviderModule: "vidlink",
  rivestreamProviderModule: "rivestream",
  moanatvProviderModule: "moanatv",
  movyProviderModule: "movy",
  vidrockProviderModule: "vidrock",
  vidboltProviderModule: "vidbolt",
  filesunProviderModule: "filesun",
  animeonsenProviderModule: "animeonsen",
  animeparadiseProviderModule: "animeparadise",
  allmangaProviderModule: "allmanga",
  hianimeProviderModule: "hianime",
  animeggProviderModule: "animegg",
  kickassanimeProviderModule: "kickassanime",
  miruroProviderModule: "miruro",
  anilightProviderModule: "anilight",
  anidapProviderModule: "anidap",
  anizoneProviderModule: "anizone",
  youtubeProviderModule: "youtube",
};

const PROVIDER_ID_CONSTANTS: Record<string, string> = {
  ALLANIME_PROVIDER_ID: "allanime",
  ANIDAP_PROVIDER_ID: "anidap",
  ANILIGHT_PROVIDER_ID: "anilight",
  ANIMEGG_PROVIDER_ID: "animegg",
  ANIZONE_PROVIDER_ID: "anizone",
  HIANIME_PROVIDER_ID: "hianime",
  KICKASSANIME_PROVIDER_ID: "kickassanime",
  MIRURO_PROVIDER_ID: "miruro",
  MOANATV_PROVIDER_ID: "moanatv",
  MOVY_PROVIDER_ID: "movy",
  RIVESTREAM_PROVIDER_ID: "rivestream",
  VIDROCK_PROVIDER_ID: "vidrock",
  VIDBOLT_PROVIDER_ID: "vidbolt",
  FILESUN_PROVIDER_ID: "filesun",
  ANIMEONSEN_PROVIDER_ID: "animeonsen",
  ANIMEPARADISE_PROVIDER_ID: "animeparadise",
  VIDLINK_PROVIDER_ID: "vidlink",
  YOUTUBE_PROVIDER_ID: "youtube",
};

function readExistingMetadata(filePath: string): Record<string, unknown> | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * The metadata's content identity.
 *
 * Provenance (`syncedAt`, `cliSourceRevision`) used to live in this file and
 * moved on every regeneration and every commit while saying nothing about
 * whether the docs content changed; the input fingerprints moved for the same
 * reason, re-hashing on every unrelated source or docs-tree edit. That
 * guaranteed a conflict between any two branches that both regenerated, which
 * is exactly what happened on four consecutive PRs. They now live in a
 * gitignored sidecar, so this file changes only when its content does and the
 * identity is simply the whole payload.
 *
 * Exported because `check-codegen-freshness.ts` must ask the identical question.
 */
export function metadataIdentity(value: Record<string, unknown>): string {
  return JSON.stringify(value);
}

function resolveProviderId(rawId: string, fallbackDir: string): string {
  let id = rawId.replace(/['"]/g, "");
  if (PROVIDER_ID_CONSTANTS[id]) {
    id = PROVIDER_ID_CONSTANTS[id];
  }
  return id || fallbackDir;
}

function parseManifest(manifestPath: string, fallbackDir: string): ProviderMetadata {
  const content = fs.readFileSync(manifestPath, "utf-8");
  const normalizedContent = content.replace(/\n\s*/g, " ");

  const idMatch = content.match(/id:\s*([A-Za-z0-9_]+|["'][^"']+["'])/);
  const id = idMatch ? resolveProviderId(idMatch[1], fallbackDir) : fallbackDir;

  return {
    id,
    displayName: extractString(normalizedContent, "displayName") || fallbackDir,
    description: extractString(normalizedContent, "description") || "",
    domain: extractString(normalizedContent, "domain") || "",
    recommended: extractBoolean(normalizedContent, "recommended"),
    mediaKinds: extractArray(normalizedContent, "mediaKinds"),
    capabilities: extractArray(normalizedContent, "capabilities"),
    notes: extractArray(normalizedContent, "notes"),
  };
}

function syncProvidersFromContainer(): ProviderMetadata[] {
  const containerPath = path.join(ROOT_DIR, "apps/cli/src/container/bootstrap-providers.ts");
  const content = fs.readFileSync(containerPath, "utf-8");
  const arrayMatch = content.match(/orderProviderModulesByPriority\(\s*\[([\s\S]*?)\]\s*,/);
  if (!arrayMatch) {
    throw new Error(
      "Could not parse providerModules from apps/cli/src/container/bootstrap-providers.ts",
    );
  }

  const moduleNames = [...arrayMatch[1].matchAll(/(\w+ProviderModule)/g)].map((m) => m[1]);
  if (moduleNames.length === 0) {
    throw new Error("No provider modules found in bootstrap-providers.ts");
  }

  const providers: ProviderMetadata[] = [];
  for (const moduleName of moduleNames) {
    const dir = PROVIDER_MODULE_DIR[moduleName];
    if (!dir) {
      throw new Error(`Unknown provider module in bootstrap-providers.ts: ${moduleName}`);
    }
    const manifestPath = path.join(ROOT_DIR, `packages/providers/src/${dir}/manifest.ts`);
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Missing manifest for registered provider: ${manifestPath}`);
    }
    providers.push(parseManifest(manifestPath, dir));
  }

  return providers;
}

function syncCommands(): CommandMetadata[] {
  const cmdRegistryPath = path.join(ROOT_DIR, "apps/cli/src/domain/session/command-registry.ts");
  if (!fs.existsSync(cmdRegistryPath)) {
    throw new Error(`Command registry not found: ${cmdRegistryPath}`);
  }

  const content = fs.readFileSync(cmdRegistryPath, "utf-8");
  const startIndex = content.indexOf("export const COMMANDS: readonly AppCommand[] = [");
  if (startIndex === -1) {
    throw new Error("COMMANDS array not found in command-registry.ts");
  }

  const block = content.slice(startIndex);
  const items: CommandMetadata[] = [];
  const itemRegex =
    /\{\s*(?:\/\/[^\n]*\n\s*)*id:\s*["']([^"']+)["'],\s*label:\s*["']([^"']+)["'],\s*aliases:\s*\[([^\]]*)\](?:,\s*description:\s*"([^"]*)")?[^}]*\}/g;

  let match;
  while ((match = itemRegex.exec(block)) !== null) {
    const [, id, label, rawAliases, description] = match;
    const aliases = rawAliases
      ? rawAliases
          .split(",")
          .map((a: string) => a.trim().replace(/['"]/g, ""))
          .filter(Boolean)
      : [];
    items.push({
      id,
      label,
      aliases,
      description: description || "",
    });
  }

  return items;
}

function parseHelpTextFlags(helpText: string): CliOptionMetadata[] {
  const options: CliOptionMetadata[] = [];
  const lines = helpText.split("\n");

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("USAGE") || trimmed.startsWith("LAUNCH")) continue;
    if (trimmed.startsWith("DISPLAY") || trimmed.startsWith("PATHS")) continue;
    if (trimmed.startsWith("DIAGNOSTICS") || trimmed.startsWith("MAINTENANCE")) continue;
    if (trimmed.startsWith("mpv") || trimmed.startsWith("Inside the app")) continue;
    if (trimmed.startsWith("Kunai ")) continue;

    const flagMatch = trimmed.match(
      /^(?:([a-zA-Z0-9-]+),\s+)?(--[a-zA-Z0-9-]+)(?:\s+<[^>]+>)?\s{2,}(.+)$/,
    );
    if (!flagMatch) continue;

    const [, shortPart, longFlag, description] = flagMatch;
    const desc = description.trim();
    // `--continue, --resume  …` is two long flags, not a short+long pair.
    if (shortPart?.startsWith("--")) {
      options.push({ short: "", long: shortPart, description: desc });
    }
    const short = shortPart?.startsWith("-") && !shortPart.startsWith("--") ? shortPart : "";

    options.push({
      short,
      long: longFlag,
      description: desc,
    });
  }

  return options;
}

function syncCliOptionsFromHelp(): CliOptionMetadata[] {
  const cliArgsPath = path.join(ROOT_DIR, "apps/cli/src/cli-args.ts");
  const content = fs.readFileSync(cliArgsPath, "utf-8");
  const helpMatch = content.match(
    /export function buildCliHelpText\([^)]*\): string \{\s*return `([\s\S]*?)`;\s*\}/,
  );
  if (!helpMatch) {
    throw new Error("buildCliHelpText() not found in apps/cli/src/cli-args.ts");
  }

  const options = parseHelpTextFlags(helpMatch[1]);
  const download = options.find((opt) => opt.long === "--download");
  if (download) {
    download.description =
      "Download-only flow for a selected title (use with -S or -i; does not open the shell queue)";
  }

  const seen = new Set<string>();
  return options.filter((opt) => {
    if (seen.has(opt.long)) return false;
    seen.add(opt.long);
    return true;
  });
}

type FeatureStatusEntry = {
  readonly id: string;
  readonly label: string;
  readonly status: "shipped" | "beta" | "planned";
  readonly description: string;
};

type RuntimeBaseline = {
  readonly bun: string;
  readonly mpv: string;
};

type ShortcutMetadata = {
  readonly id: string;
  readonly scope: string;
  readonly group: string;
  readonly keys: string;
  readonly label: string;
  readonly tier: "core" | "surface";
  readonly order: number;
};

type ProviderLaneMetadata = {
  readonly defaultProvider: string;
  readonly fallbackPriority: readonly string[];
  readonly order: readonly string[];
};

type ProviderDefaultsMetadata = {
  readonly revision: number;
  readonly series: ProviderLaneMetadata;
  readonly anime: ProviderLaneMetadata;
  readonly youtube: ProviderLaneMetadata;
};

type ReleaseTargetMetadata = {
  readonly id: string;
  readonly triple: string;
  readonly out: string;
  readonly os: string;
  readonly arch: string;
  readonly libc: string | undefined;
  readonly supportTier: "supported" | "beta" | "experimental";
  readonly archiveName: string;
};

type PlayerSupportMetadata = {
  readonly desktopManagedPlayers: readonly string[];
  readonly androidTargets: readonly string[];
};

function parseFeatureStatusYaml(content: string): FeatureStatusEntry[] {
  const features: FeatureStatusEntry[] = [];
  const allowed = new Set(["shipped", "beta", "planned"]);
  let current: Partial<FeatureStatusEntry> | null = null;

  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "features:") continue;

    const listMatch = line.match(/^- id:\s*(.+)$/);
    if (listMatch) {
      if (current?.id && current.label && current.status && current.description) {
        features.push(current as FeatureStatusEntry);
      }
      current = { id: listMatch[1] };
      continue;
    }

    if (!current) continue;
    const propMatch = line.match(/^(label|status|description):\s*(.+)$/);
    if (!propMatch) continue;
    const [, key, value] = propMatch;
    if (key === "label") current.label = value;
    if (key === "status") {
      if (!allowed.has(value)) {
        throw new Error(`Invalid feature status "${value}" for ${current.id}`);
      }
      current.status = value as FeatureStatusEntry["status"];
    }
    if (key === "description") current.description = value;
  }

  if (current?.id && current.label && current.status && current.description) {
    features.push(current as FeatureStatusEntry);
  }

  return features;
}

function syncFeatureStatus(): FeatureStatusEntry[] {
  const yamlPath = path.join(ROOT_DIR, "docs/feature-status.yaml");
  if (!fs.existsSync(yamlPath)) {
    throw new Error(`Missing feature status file: ${yamlPath}`);
  }
  return parseFeatureStatusYaml(fs.readFileSync(yamlPath, "utf-8"));
}

function syncRuntimeBaseline(): RuntimeBaseline {
  const docsPkg = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, "apps/docs/package.json"), "utf-8"),
  ) as { engines?: { bun?: string } };
  const bunEngine = docsPkg.engines?.bun?.replace(/^>=/, "") ?? "1.3.9";
  return {
    bun: bunEngine,
    mpv: "0.38+",
  };
}

function extractConfigString(content: string, key: string): string {
  const match = content.match(new RegExp(`\\b${key}:\\s*"([^"]+)"`));
  if (!match?.[1]) throw new Error(`Missing string config value: ${key}`);
  return match[1];
}

function extractConfigStringArray(content: string, key: string): string[] {
  const match = content.match(new RegExp(`\\b${key}:\\s*\\[([\\s\\S]*?)\\]`));
  if (!match?.[1]) throw new Error(`Missing array config value: ${key}`);
  return [...match[1].matchAll(/"([^"]+)"/g)]
    .map((entry) => entry[1])
    .filter((entry): entry is string => Boolean(entry));
}

function providerLane(defaultProvider: string, fallbackPriority: string[]): ProviderLaneMetadata {
  return {
    defaultProvider,
    fallbackPriority,
    order: [...new Set([defaultProvider, ...fallbackPriority])],
  };
}

function syncProviderDefaults(): ProviderDefaultsMetadata {
  const defaultsPath = path.join(ROOT_DIR, "packages/config/src/defaults.ts");
  const content = fs.readFileSync(defaultsPath, "utf-8");
  const revisionMatch = content.match(/\bproviderDefaultsRevision:\s*(\d+)/);
  if (!revisionMatch?.[1]) {
    throw new Error("Missing providerDefaultsRevision in packages/config/src/defaults.ts");
  }

  const seriesDefault = extractConfigString(content, "provider");
  const animeDefault = extractConfigString(content, "animeProvider");
  const youtubeDefault = extractConfigString(content, "youtubeProvider");
  return {
    revision: Number(revisionMatch[1]),
    series: providerLane(seriesDefault, extractConfigStringArray(content, "providerPriority")),
    anime: providerLane(animeDefault, extractConfigStringArray(content, "animeProviderPriority")),
    youtube: providerLane(
      youtubeDefault,
      extractConfigStringArray(content, "youtubeProviderPriority"),
    ),
  };
}

function extractTargetField(block: string, key: string): string {
  const match = block.match(new RegExp(`\\b${key}:\\s*"([^"]+)"`));
  if (!match?.[1]) throw new Error(`Missing release target field: ${key}`);
  return match[1];
}

function syncReleaseTargets(): ReleaseTargetMetadata[] {
  const targetsPath = path.join(ROOT_DIR, "apps/cli/src/services/update/platform-assets.ts");
  const content = fs.readFileSync(targetsPath, "utf-8");
  const blocks = [...content.matchAll(/releaseBinaryTarget\(\{([\s\S]*?)\}\s*\)/g)].map(
    (match) => match[1],
  );
  if (blocks.length === 0) {
    throw new Error("No releaseBinaryTarget entries found in platform-assets.ts");
  }

  return blocks.map((block) => {
    if (!block) throw new Error("Empty releaseBinaryTarget entry in platform-assets.ts");
    const out = extractTargetField(block, "out");
    const os = extractTargetField(block, "os");
    const supportTier = extractTargetField(block, "supportTier");
    if (supportTier !== "supported" && supportTier !== "beta" && supportTier !== "experimental") {
      throw new Error(`Invalid release support tier: ${supportTier}`);
    }
    const libcMatch = block.match(/\blibc:\s*"([^"]+)"/);
    const archiveStem = out.endsWith(".exe") ? out.slice(0, -4) : out;
    return {
      id: extractTargetField(block, "id"),
      triple: extractTargetField(block, "triple"),
      out,
      os,
      arch: extractTargetField(block, "arch"),
      libc: libcMatch?.[1],
      supportTier,
      archiveName: `${archiveStem}.${os === "windows" ? "zip" : "tar.gz"}`,
    };
  });
}

function unionStringValues(content: string, typeName: string): string[] {
  const match = content.match(new RegExp(`export type ${typeName} =([^;]+);`));
  if (!match?.[1]) throw new Error(`Missing union type: ${typeName}`);
  return [...match[1].matchAll(/"([^"]+)"/g)]
    .map((entry) => entry[1])
    .filter((entry): entry is string => Boolean(entry));
}

function syncPlayerSupport(): PlayerSupportMetadata {
  const playerChoicePath = path.join(ROOT_DIR, "apps/cli/src/domain/playback/player-choice.ts");
  const content = fs.readFileSync(playerChoicePath, "utf-8");
  return {
    desktopManagedPlayers: unionStringValues(content, "PlayerChoice").filter(
      (choice) => choice !== "auto",
    ),
    androidTargets: unionStringValues(content, "DetachedPlayerTarget"),
  };
}

function syncShortcuts(): ShortcutMetadata[] {
  return publicShortcutMetadata().map((row) => ({
    id: row.id,
    scope: row.scope,
    group: row.group,
    keys: row.keys,
    label: row.label,
    tier: row.tier,
    order: row.order,
  }));
}

function readPackageVersion(): string {
  const pkgPath = path.join(ROOT_DIR, "apps/cli/package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8")) as { version?: string };
  return pkg.version ?? "0.0.0";
}

export function buildMetadata(): Record<string, unknown> {
  const providers = syncProvidersFromContainer();
  const commands = syncCommands();
  const cliOptions = syncCliOptionsFromHelp();
  const version = readPackageVersion();
  const featureStatus = syncFeatureStatus();
  const runtimeBaseline = syncRuntimeBaseline();
  const shortcuts = syncShortcuts();
  const providerDefaults = syncProviderDefaults();
  const releaseTargets = syncReleaseTargets();
  const playerSupport = syncPlayerSupport();

  return {
    version,
    cliVersion: version,
    commandCount: commands.length,
    providerIds: providers.map((p) => p.id),
    providers,
    commands,
    cliOptions,
    featureStatus,
    runtimeBaseline,
    shortcuts,
    providerDefaults,
    releaseTargets,
    playerSupport,
  };
}

function main() {
  console.log("Syncing code metadata as source of truth for docs...");
  const metadata = buildMetadata();

  const outputPath = path.join(DOCS_LIB_DIR, "generated-metadata.json");
  const existing = readExistingMetadata(outputPath);
  if (existing && metadataIdentity(existing) === metadataIdentity(metadata)) {
    formatGeneratedFile(outputPath);
    writeProvenance();
    console.log(`Metadata already up to date at: ${outputPath}`);
    return;
  }

  fs.writeFileSync(outputPath, JSON.stringify(metadata, null, 2), "utf-8");
  formatGeneratedFile(outputPath);
  writeProvenance();
  console.log(`Successfully generated metadata at: ${outputPath}`);
}

/**
 * When this ran, against which revision, and the input fingerprints — written
 * every time, never committed.
 *
 * Kept out of `generated-metadata.json` because these values change on every
 * regeneration, every commit, and every unrelated source or docs-tree edit
 * regardless of whether the docs content changed, so committing them made
 * every pair of docs branches conflict on this file. The freshness gate asks
 * whether the committed payload matches a fresh build, so the fingerprints
 * recorded here are diagnostic only.
 */
function writeProvenance(): void {
  const provenancePath = path.join(DOCS_LIB_DIR, "generated-provenance.json");
  fs.writeFileSync(
    provenancePath,
    JSON.stringify(
      {
        syncedAt: new Date().toISOString(),
        cliSourceRevision: resolveCliSourceRevision(ROOT_DIR),
        cliSourceFingerprint: computeCliSourceFingerprint(ROOT_DIR),
        docsContentFingerprint: computeDocsContentFingerprint(ROOT_DIR),
        featureStatusRevision: computeFeatureStatusRevision(ROOT_DIR),
      },
      null,
      2,
    ),
    "utf-8",
  );
}

if (import.meta.main) {
  main();
}
