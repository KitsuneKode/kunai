import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_ROOT = path.resolve(import.meta.dir, "../../..");

/** Local Claude Code reference copies — must never be tracked in git. */
export const INSTALLER_REFERENCE_PREFIX = "docs/installer-reference/" as const;

/**
 * Public surfaces the 0.3.0 release-doc contract reads.
 * Keep this list focused on user-facing truth; do not include installer-reference.
 */
export const PUBLIC_TRUTH_SURFACES = [
  "README.md",
  "apps/cli/README.md",
  "apps/cli/src/cli-help.txt",
  "apps/docs/components/docs/quick-start-steps.tsx",
  "apps/docs/lib/home-content.ts",
  "apps/docs/lib/install-commands.ts",
  "docs/users/getting-started.mdx",
  "docs/users/install-and-update.mdx",
  "docs/users/supported-and-unsupported.mdx",
  "docs/users/platforms.mdx",
  "docs/users/share-links.mdx",
  "docs/users/customization.mdx",
  "docs/users/feature-tour.mdx",
  "docs/users/cli-reference.mdx",
] as const;

export function readPublicTruthSurface(
  relPath: (typeof PUBLIC_TRUTH_SURFACES)[number],
  root = DEFAULT_ROOT,
): string {
  return fs.readFileSync(path.join(root, relPath), "utf-8");
}

function listDocContentFiles(docsRoot: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // Never fingerprint local installer-reference scratch copies or
        // non-published superpowers plans/specs (fumadocs only ships users/developer).
        if (
          (entry.name === "installer-reference" || entry.name === "superpowers") &&
          path.basename(dir) === "docs"
        ) {
          continue;
        }
        walk(fullPath);
        continue;
      }
      if (entry.name.endsWith(".md") || entry.name.endsWith(".mdx")) {
        files.push(fullPath);
      }
    }
  };
  walk(docsRoot);
  return files.sort();
}

function listProviderManifests(root: string): string[] {
  const providersDir = path.join(root, "packages/providers/src");
  if (!fs.existsSync(providersDir)) return [];
  return fs
    .readdirSync(providersDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(providersDir, entry.name, "manifest.ts"))
    .filter((manifestPath) => fs.existsSync(manifestPath))
    .sort();
}

export function resolveCliSourceRevision(root = DEFAULT_ROOT): string {
  // `SOURCE_COMMIT` is the explicit answer. `VERCEL_GIT_COMMIT_SHA` is supplied
  // automatically on every Vercel build and is more reliable there than shelling
  // out to git, which can fail on a shallow or detached deployment clone.
  const envCommit = process.env.SOURCE_COMMIT?.trim() || process.env.VERCEL_GIT_COMMIT_SHA?.trim();
  if (envCommit) {
    return envCommit.slice(0, 12);
  }

  const result = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });

  if (result.exitCode === 0) {
    return new TextDecoder().decode(result.stdout).trim();
  }

  return "unknown";
}

export function computeCliSourceFingerprint(root = DEFAULT_ROOT): string {
  const hash = crypto.createHash("sha256");
  const cliFiles = [
    "apps/cli/src/container.ts",
    "apps/cli/src/container/bootstrap-providers.ts",
    "apps/cli/src/domain/session/command-registry.ts",
    "apps/cli/src/domain/session/command-list.ts",
    "apps/cli/src/cli-help.txt",
    "apps/cli/src/app-shell/keybindings.ts",
  ];

  for (const rel of cliFiles) {
    const fullPath = path.join(root, rel);
    hash.update(rel);
    hash.update(fs.readFileSync(fullPath));
  }

  for (const manifestPath of listProviderManifests(root)) {
    const rel = path.relative(root, manifestPath);
    hash.update(rel);
    hash.update(fs.readFileSync(manifestPath));
  }

  return hash.digest("hex");
}

export function computeDocsContentFingerprint(root = DEFAULT_ROOT): string {
  const hash = crypto.createHash("sha256");
  const docsRoot = path.join(root, "docs");
  const featureStatusPath = path.join(root, "docs/feature-status.yaml");

  for (const filePath of listDocContentFiles(docsRoot)) {
    const rel = path.relative(root, filePath);
    hash.update(rel);
    hash.update(fs.readFileSync(filePath));
  }

  if (fs.existsSync(featureStatusPath)) {
    hash.update("docs/feature-status.yaml");
    hash.update(fs.readFileSync(featureStatusPath));
  }

  return hash.digest("hex");
}

export function computeFeatureStatusRevision(root = DEFAULT_ROOT): string {
  const featureStatusPath = path.join(root, "docs/feature-status.yaml");
  return crypto.createHash("sha256").update(fs.readFileSync(featureStatusPath)).digest("hex");
}
