import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";

import {
  compileBinaryBuildOptions,
  releaseCompileFlags,
  STARTUP_ORDER_FILE,
  UNUSED_BUN_FEATURES,
  WATCHDOG_WORKER_ENTRY,
} from "../../../scripts/build-shared";

const CLI_ROOT = resolve(import.meta.dir, "../../..");
const REPO_ROOT = resolve(CLI_ROOT, "../..");

/**
 * How each feature `UNUSED_BUN_FEATURES` cuts from release binaries is reached.
 * Nothing in development notices a use: only the shipped binary throws.
 */
const REMOVED_API = {
  archive: /\bBun\.Archive\b/,
  "bun-info": /\/bun:info\b/,
  bundler: /\bBun\.build\b/,
  cookie: /\bBun\.Cookie/,
  dialogs: /(?<![.\w])(?:alert|confirm|prompt)\("/,
  diff: /\bBun\.diff\b/,
  execve: /\bprocess\.execve\b/,
  ffi: /["']bun:ffi["']|\bBun\.FFI\b/,
  "fs-router": /\bBun\.FileSystemRouter\b/,
  glob: /\bBun\.Glob\b/,
  "html-rewriter": /\bHTMLRewriter\b/,
  http2: /["'](?:node:)?http2["']/,
  http3: /\bhttp3: *true/,
  inspector: /["']node:inspector/,
  json5: /\bBun\.JSON5\b/,
  jsonc: /\bBun\.JSONC\b/,
  jsonl: /\bBun\.JSONL\b/,
  macros: /with *\{ *type: *["']macro["']/,
  markdown: /\bBun\.markdown\b/,
  "native-addons": /\bprocess\.dlopen\b|\.node["']/,
  plugin: /\bBun\.plugin\b/,
  redis: /\bBun\.(?:redis|RedisClient)\b/,
  reload: /\bimport\.meta\.hot\b/,
  s3: /\bBun\.(?:s3|S3Client)\b|["'`]s3:\/\//,
  secrets: /\bBun\.secrets\b/,
  semver: /\bBun\.semver\b/,
  "shadow-realm": /\bShadowRealm\b/,
  shell: /\bBun\.\$|import *\{[^}]*\$[^}]*\} *from *["']bun["']/,
  sql: /\bBun\.(?:sql|SQL)\b/,
  temporal: /\bTemporal\./,
  terminal: /\bBun\.Terminal\b|\bterminal: *\{ *cols/,
  toml: /\bBun\.TOML\b/,
  udp: /["'](?:node:)?dgram["']|\bBun\.udpSocket\b/,
  "url-pattern": /\bnew URLPattern\b/,
  webview: /\bBun\.WebView\b/,
  xml: /\bBun\.XML\b/,
  yaml: /\bBun\.YAML\b/,
} satisfies Record<string, RegExp>;

/** Kept for downloaded source packs, whose signature is checked first. */
const RUNS_TEXT_AS_CODE =
  /\bnew Function\(|(?<![.\w])eval\(|\bBun\.Transpiler\b|\bnew Worker\((?!new URL\(")/;

function shippedSources(): readonly string[] {
  const packages = readdirSync(join(REPO_ROOT, "packages")).map((name) =>
    join(REPO_ROOT, "packages", name, "src"),
  );
  return [join(CLI_ROOT, "src"), ...packages.filter((path) => existsSync(path))].flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((path) => /\.tsx?$/.test(path))
      .map((path) => join(root, path)),
  );
}

test("every removed Bun feature has a pattern that would catch its use", () => {
  expect(Object.keys(REMOVED_API).sort()).toEqual([...UNUSED_BUN_FEATURES].sort());
});

const repoPath = (path: string) => relative(REPO_ROOT, path).replaceAll("\\", "/");

test("shipped code uses no Bun feature that release binaries leave out", () => {
  const uses = shippedSources().flatMap((path) => {
    const source = readFileSync(path, "utf8").replace(/^\s*(?:\/\/|\/?\*).*$/gm, "");
    return Object.entries(REMOVED_API)
      .filter(([, pattern]) => pattern.test(source))
      .map(([feature]) => `${repoPath(path)}: ${feature}`);
  });
  expect(uses).toEqual([]);
});

test("only the source pack host turns text into code", () => {
  const uses = shippedSources()
    .filter((path) => RUNS_TEXT_AS_CODE.test(readFileSync(path, "utf8")))
    .map(repoPath);
  expect(uses).toEqual(["packages/providers/src/pack/host.ts"]);
});

test("only ahead-of-time builds drop features; the others name the watchdog worker", () => {
  const target = { triple: "bun-linux-x64", outfile: "/tmp/kunai" };
  const native = compileBinaryBuildOptions(CLI_ROOT, target, { aot: true });
  expect(releaseCompileFlags(native).trim).toEqual({
    locales: ["en"],
    remove: UNUSED_BUN_FEATURES,
  });
  expect(existsSync(releaseCompileFlags(native).aotOrder!)).toBe(true);
  expect(basename(releaseCompileFlags(native).aotOrder!)).toBe(basename(STARTUP_ORDER_FILE));

  const crossCompiled = compileBinaryBuildOptions(CLI_ROOT, target, { aot: false });
  expect(releaseCompileFlags(crossCompiled).trim).toEqual({ locales: ["en"] });
  expect(crossCompiled.entrypoints).toContain(join(CLI_ROOT, WATCHDOG_WORKER_ENTRY));
});
