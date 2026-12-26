import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from "node:crypto";
import { lookup } from "node:dns/promises";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { delimiter, posix, win32 } from "node:path";

import type { CoreProviderModule } from "@kunai/core";

/**
 * Everything a pack may import from outside itself. Release builds drop what
 * the app does not name (`--trim`), so a pack can only have what is named here;
 * `scripts/source-pack.ts` fails the pack build on anything else.
 */
export const PACK_BUILTINS = {
  "node:crypto": {
    createCipheriv,
    createDecipheriv,
    createHash,
    createHmac,
    createPrivateKey,
    createPublicKey,
    sign,
    verify,
  },
  "node:dns/promises": { lookup },
  "node:fs": { existsSync, readdirSync, readFileSync },
  "node:path": { delimiter, posix, win32 },
} as const;

/** The same for `Bun`: inside a pack, these members are all of it. */
export const PACK_BUN_APIS = {
  gunzipSync: Bun.gunzipSync,
  hash: Bun.hash,
  sleep: Bun.sleep,
  spawn: Bun.spawn,
  spawnSync: Bun.spawnSync,
  which: Bun.which,
};

/** Passed to the pack as `kunaiHost`. */
export type SourcePackHost = {
  /** Bun compiles `import … from "node:fs"` to this. */
  readonly require: (name: string) => object;
  readonly provide: (load: () => Promise<readonly CoreProviderModule[]>) => void;
};

/**
 * Run a pack and return its sources. The caller has already checked the
 * signature and hash: this executes the text it is given.
 */
export async function runSourcePack(
  code: string,
  expectedIds: readonly string[],
): Promise<readonly CoreProviderModule[]> {
  let load: (() => Promise<readonly CoreProviderModule[]>) | null = null;
  const host: SourcePackHost = {
    require(name) {
      const builtin = Object.entries(PACK_BUILTINS).find(([id]) => id === `node:${name}`)?.[1];
      if (!builtin) throw new Error(`the app gives packs no ${name}`);
      return builtin;
    },
    provide(next) {
      load = next;
    },
  };
  new Function("kunaiHost", "Bun", code)(host, PACK_BUN_APIS);
  // SAFETY: `provide` ran inside the pack, where the compiler cannot see the assignment.
  const provided = load as (() => Promise<readonly CoreProviderModule[]>) | null;
  if (!provided) throw new Error("the pack has no sources");
  const modules = await provided();
  const found = modules.map((module) => module.providerId);
  if (found.join(" ") !== expectedIds.join(" ")) {
    throw new Error(`the pack holds ${found.join(", ")}, not ${expectedIds.join(", ")}`);
  }
  for (const module of modules) {
    const { manifest } = module;
    // The app reads these before it plays anything, so one without them would stop it at start.
    const complete =
      manifest?.id === module.providerId &&
      Boolean(manifest.displayName && manifest.domain) &&
      [manifest.mediaKinds, manifest.capabilities, manifest.runtimePorts].every(Array.isArray) &&
      manifest.mediaKinds.length > 0;
    if (!complete || !module.resolve) {
      throw new Error(`${module.providerId} is not a usable source`);
    }
  }
  return modules;
}
