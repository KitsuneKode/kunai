/**
 * Packs `src/host/signature.ts` into one function that stands after the script. It is kept in
 * the repository because the site serves the script without building it.
 */
import { join } from "node:path";

const host = join(import.meta.dir, "../src/host");

export async function packedSignature(): Promise<string> {
  const built = await Bun.build({
    entrypoints: [join(host, "signature.ts")],
    target: "browser",
    format: "esm",
    minify: true,
  });
  const code = (await built.outputs[0]?.text())?.trim() ?? "";
  // The one `export{a as digest,b as signedWith}` at the end becomes what the function returns.
  const packed = code.replace(/export\s*\{([^{}]+)\};?$/, (_, names: string) => {
    const pairs = names.split(",").map((name) => name.trim().split(" as "));
    return `return{${pairs.map(([inside, outside]) => `${outside}:${inside}`).join(",")}}`;
  });
  if (packed === code || !packed.includes("digest:")) throw new Error("the check did not pack");
  return `function signatures(){${packed}}\n`;
}

if (import.meta.main) await Bun.write(join(host, "signature.min.js"), await packedSignature());
