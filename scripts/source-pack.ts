#!/usr/bin/env bun
/**
 * Build, sign and check a source pack (`@kunai/providers/pack`).
 *
 *   bun run scripts/source-pack.ts build --out <dir> [--revision <seconds>]
 *   bun run scripts/source-pack.ts sign --in <dir>
 *   bun run scripts/source-pack.ts check --in <dir> --binary <kunai>
 *
 * `sign` reads KUNAI_CHECKSUM_SIGNING_KEY. `check` installs the signed pack in a
 * throwaway profile and asks that binary to load it, which is the only proof
 * that apps already out there can. Both use the pinned release key, or the
 * throwaway one of a smoke build (KUNAI_SMOKE_RELEASE_KEY_SPKI).
 */
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { updateSourcePack } from "../apps/cli/src/services/providers/source-pack";
import releaseKey from "../apps/cli/src/services/update/release-key.json";
import {
  PACK_BUILTINS,
  PACK_BUN_APIS,
  parseSignedSourcePackManifest,
  runSourcePack,
  SOURCE_PACK_API,
  SOURCE_PACK_MANIFEST_NAME,
  sourcePackFileName,
  sourcePackStatement,
  type SignedSourcePackManifest,
  type SourcePackManifest,
} from "../packages/providers/src/pack";
import { SOURCE_ROSTER } from "../packages/providers/src/source-roster";
import { PROFILE_MARKER, PROFILE_MARKER_CONTENT } from "../packages/storage/src/paths";
import { isJsonObject, type JsonValue } from "../packages/types/src/json-value";

const ROOT = resolve(import.meta.dir, "..");
const ENTRY = join(ROOT, "packages/providers/src/pack/entry.ts");

export type BuiltSourcePack = {
  readonly code: string;
  readonly gzip: Uint8Array<ArrayBuffer>;
  readonly manifest: SourcePackManifest;
};

function git(...args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  if (!result.success) throw new Error(`git ${args[0]} failed: ${result.stderr}`);
  return result.stdout.toString().trim();
}

/** Imports an installed app could not satisfy: it only has what `PACK_BUILTINS` names. */
export function importsMissingFromHost(source: string): readonly string[] {
  const missing: string[] = [];
  for (const [, clause = "", id = ""] of source.matchAll(
    /^\s*(?:import|export)\s+(?!type\b)([^;"']*?)\s*from\s*["']((?:node:|bun\b)[^"']*)["']/gm,
  )) {
    const members = Object.entries(PACK_BUILTINS).find(([name]) => name === id)?.[1];
    const names = /^\{([^}]*)\}$/.exec(clause.trim())?.[1];
    if (!members || names === undefined) {
      missing.push(`${id} (${clause.trim()})`);
      continue;
    }
    for (const name of names.split(",").map((part) => part.trim().split(/\s+as\s+/)[0] ?? "")) {
      if (name && !name.startsWith("type ") && !(name in members)) missing.push(`${id} ${name}`);
    }
  }
  // The compiler of a release build does not see an import inside a pack.
  for (const [, id] of source.matchAll(/\bimport\(\s*["']((?:node:|bun\b)[^"']*)["']/g)) {
    missing.push(`${id} (loaded with import())`);
  }
  return missing;
}

export async function buildSourcePack(at: {
  readonly commit: string;
  readonly revision: number;
}): Promise<BuiltSourcePack> {
  const result = await Bun.build({
    entrypoints: [ENTRY],
    target: "bun",
    format: "iife",
    minify: true,
    env: "disable",
    define: { "process.env.NODE_ENV": '"production"' },
    metafile: true,
  });
  const script = result.outputs[0];
  if (!result.success || !script)
    throw new AggregateError(result.logs, "The source pack did not build");
  const missingImports = Object.keys(result.metafile?.inputs ?? {}).flatMap((path) =>
    importsMissingFromHost(readFileSync(resolve(path), "utf8")).map((what) => `${path}: ${what}`),
  );
  if (missingImports.length > 0) {
    throw new Error(`Installed apps do not give packs:\n${missingImports.join("\n")}`);
  }

  // A plain script has no `import.meta`, so Bun's helper asks the app instead.
  const code = `"use strict";${(await script.text())
    .replace(/^(?:\/\/[^\n]*\n)+/, "")
    .replace("=import.meta.require;", "=kunaiHost.require;")}`;

  const allowed = new Set(Object.keys(PACK_BUN_APIS));
  const missing = [
    ...new Set([...code.matchAll(/\bBun\.(\w+)/g)].map((match) => match[1] ?? "")),
  ].filter((name) => !allowed.has(name));
  if (missing.length > 0) {
    throw new Error(
      `Installed apps do not give packs ${missing.map((name) => `Bun.${name}`).join(", ")}`,
    );
  }
  // Runs it as an app would, so anything a plain script cannot do fails here.
  const sources = SOURCE_ROSTER.map((entry) => entry.id);
  await runSourcePack(code, sources);
  return {
    code,
    gzip: Bun.gzipSync(Buffer.from(code), { level: 9 }),
    manifest: {
      schemaVersion: 1,
      api: SOURCE_PACK_API,
      revision: at.revision,
      file: sourcePackFileName(at.revision),
      sha256: createHash("sha256").update(code).digest("hex"),
      commit: at.commit,
      sources,
    },
  };
}

export function signSourcePack(
  manifest: SourcePackManifest,
  privateKeyPem: string,
  spki: string,
): SignedSourcePackManifest {
  const key = createPrivateKey(privateKeyPem);
  const own = createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64");
  if (own !== spki) throw new Error("The signing key is not the one installed apps trust");
  const statement = Buffer.from(sourcePackStatement(manifest));
  return { signature: sign(null, statement, key).toString("base64"), manifest };
}

function trustedKey(): string {
  return process.env.KUNAI_SMOKE_RELEASE_KEY_SPKI?.trim() || releaseKey.ed25519Spki;
}

/** Load the pack in `dir` with a compiled Kunai. Returns what it answered. */
export async function checkWithBinary(dir: string, binary: string): Promise<string> {
  const profile = mkdtempSync(join(tmpdir(), "kunai-source-pack-check-"));
  try {
    mkdirSync(join(profile, "home"));
    mkdirSync(join(profile, "kunai"));
    writeFileSync(join(profile, "kunai", PROFILE_MARKER), PROFILE_MARKER_CONTENT, { mode: 0o600 });
    const update = await updateSourcePack({
      dir: join(profile, "kunai", "cache", "source-pack"),
      statePath: join(profile, "kunai", "config", "source-pack.json"),
      publicKey: trustedKey(),
      bundledRevision: 0,
      urlFor: (file) => file,
      fetchImpl: async (file) => new Response(Bun.file(join(dir, file))),
      now: Date.now,
    });
    if (update.status !== "updated") {
      throw new Error(update.status === "failed" ? update.reason : `Pack is ${update.status}`);
    }
    const run = Bun.spawnSync([resolve(binary), "providers", "verify", "--json"], {
      env: {
        PATH: process.env.PATH,
        HOME: join(profile, "home"),
        KUNAI_CONFIG_DIR: join(profile, "kunai"),
        DO_NOT_TRACK: "1",
      },
    });
    // SAFETY: JSON.parse returns JSON values; the fields are checked below.
    const answer = JSON.parse(run.stdout.toString() || "null") as JsonValue;
    const pack = isJsonObject(answer) ? answer.sourcePack : undefined;
    if (
      !isJsonObject(pack) ||
      pack.status !== "active" ||
      pack.revision !== update.manifest.revision
    ) {
      throw new Error(
        `${binary} does not use the pack: ${JSON.stringify(pack ?? run.stderr.toString())}`,
      );
    }
    return `${binary} runs all ${update.manifest.sources.length} sources from ${update.manifest.file}`;
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

async function main(argv: readonly string[]): Promise<string> {
  const option = (name: string) => {
    const at = argv.indexOf(name);
    return at < 0 ? undefined : argv[at + 1];
  };
  const need = (name: string) => {
    const value = option(name);
    if (!value) throw new Error(`${argv[0]} needs ${name}`);
    return value;
  };
  if (argv[0] === "build") {
    const dir = resolve(need("--out"));
    const revision = Number(option("--revision") ?? git("log", "-1", "--format=%ct"));
    const { gzip, manifest } = await buildSourcePack({
      commit: git("rev-parse", "HEAD"),
      revision,
    });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, manifest.file), gzip);
    writeFileSync(
      join(dir, SOURCE_PACK_MANIFEST_NAME),
      `${JSON.stringify({ signature: "", manifest }, null, 2)}\n`,
    );
    return `Built ${manifest.file}: ${manifest.sources.length} sources, ${Math.round(gzip.length / 1024)} KB`;
  }
  if (argv[0] === "sign") {
    const path = join(resolve(need("--in")), SOURCE_PACK_MANIFEST_NAME);
    // SAFETY: JSON.parse returns JSON values; the parser checks the shape.
    const unsigned = parseSignedSourcePackManifest(
      JSON.parse(readFileSync(path, "utf8")) as JsonValue,
    );
    const key = process.env.KUNAI_CHECKSUM_SIGNING_KEY;
    if (!unsigned) throw new Error(`${path} is not a source pack manifest`);
    if (!key) throw new Error("KUNAI_CHECKSUM_SIGNING_KEY is not set");
    const signed = signSourcePack(unsigned.manifest, key, trustedKey());
    writeFileSync(path, `${JSON.stringify(signed, null, 2)}\n`);
    return `Signed ${signed.manifest.file}`;
  }
  if (argv[0] === "check") return checkWithBinary(resolve(need("--in")), need("--binary"));
  throw new Error("Usage: source-pack.ts <build --out | sign --in | check --in --binary>");
}

if (import.meta.main) {
  try {
    console.log(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
