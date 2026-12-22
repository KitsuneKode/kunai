// bun .reference/design/brand/export-kanna.mjs [--masters]
// By default only pack the PNGs. --masters redraws them from the rig first.
// Requires ImageMagick 7 and, for --masters, rsvg-convert.
// --only walk idle limits an art iteration. Repack all to publish metadata.
import { join, resolve } from "node:path";

import { actions, render } from "./kanna-motion.mjs";
const docs = resolve(import.meta.dir, "../../../apps/docs");
const manifest = { frameSize: 256, baseline: 228, actions: {} };
async function run(cmd, input) {
  const proc = Bun.spawn(cmd, {
    stdin: input ? new Blob([input]) : "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
  const bytes = await new Response(proc.stdout).bytes();
  if (await proc.exited) throw Error(cmd.join(" "));
  return bytes;
}
let total = 0;
for (const [action, [frames, fps, loop]] of Object.entries(actions)) {
  manifest.actions[action] = { frames, fps, loop };
  if (Bun.argv.includes("--only") && !Bun.argv.includes(action)) continue;
  const files = [];
  for (let i = 0; i < frames; i++) {
    const file = join(import.meta.dir, "kanna-frames", action, String(i).padStart(2, "0") + ".png");
    if (Bun.argv.includes("--masters"))
      await Bun.write(file, await run(["rsvg-convert"], render(action, i)));
    const header = Buffer.from(await Bun.file(file).slice(0, 26).arrayBuffer());
    if (header.readUInt32BE(16) !== 512 || header.readUInt32BE(20) !== 512 || header[25] !== 6)
      throw Error(`Expected a 512px RGBA PNG at ${file}`);
    files.push(file);
  }
  // Quantize only the antialiasing ramp. Keep the solid fills exact.
  const pixels = await run([
    "magick",
    ...files,
    "-filter",
    "box",
    "-resize",
    "256x256",
    "+append",
    "-depth",
    "8",
    "rgba:-",
  ]);
  for (let p = 0; p < pixels.length; p += 4) {
    const alpha = pixels[p + 3];
    const x = (p / 4) % 256,
      y = Math.floor(p / (4 * frames * 256));
    if (alpha && (x === 0 || x === 255 || y === 0 || y >= manifest.baseline)) {
      throw Error(
        `${action} frame ${Math.floor(((p / 4) % (frames * 256)) / 256)} outside bounds at ${x},${y}`,
      );
    }
    if (alpha !== 255) {
      pixels[p + 3] = Math.round(alpha / 17) * 17;
      if (pixels[p] > 200) pixels.set([255, 143, 176], p);
    } else if (pixels[p] !== 255 || (pixels[p + 1] !== 143 && pixels[p + 1] !== 198)) {
      if (pixels[p] === 28 && pixels[p + 1] === 22) continue;
      for (let c = p; c < p + 3; c++) pixels[c] = Math.min(255, Math.round(pixels[c] / 8) * 8);
    }
  }
  const strip = await run(
    [
      "magick",
      "-size",
      frames * 256 + "x256",
      "-depth",
      "8",
      "rgba:-",
      "-strip",
      "-define",
      "webp:lossless=true",
      "-define",
      "webp:method=5",
      "webp:-",
    ],
    pixels,
  );
  total += await Bun.write(join(docs, "public/brand/kanna", action + ".webp"), strip);
  console.log(action, strip.length);
}
if (!Bun.argv.includes("--only")) {
  if (total >= 400000) throw Error("Sprite strips exceed 400 KB");
  await Bun.write(join(docs, "lib/kanna-frames.json"), JSON.stringify(manifest, null, 2) + "\n");
}
console.log(total, "bytes");
