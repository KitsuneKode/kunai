#!/usr/bin/env bun
/**
 * Turns one or two screen recordings into every file the hero needs.
 *
 *   bun run recording <wide 16:9> [tall 4:5]
 *
 * Writes `public/stage/recording*` and `lib/generated-recording.json`. The first
 * frame becomes the poster, which is the largest thing painted on the page, so
 * start the recording on a screen worth looking at. Without a tall file, phones
 * get the wide one. `test/recording.test.ts` fails when a file here was replaced
 * by hand and the rest was not rebuilt.
 */
import path from "node:path";

const APP = path.resolve(import.meta.dir, "..");
const STAGE = path.join(APP, "public/stage");

const CUTS = {
  wide: { file: "recording", width: 1600, height: 900, poster: 1600 },
  tall: { file: "recording-tall", width: 864, height: 1080, poster: 720 },
} as const;

async function run(cmd: string[]): Promise<string> {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const [out, error, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`${cmd[0]} failed: ${error.trim().slice(-600)}`);
  return out;
}

/** Stands for the source file in the options below, so a path with spaces stays one argument. */
const INPUT = "{input}";

const ffmpeg = (options: string, source: string, out: string) =>
  run([
    "ffmpeg",
    "-v",
    "error",
    "-y",
    ...options.split(" ").map((part) => (part === INPUT ? source : part)),
    out,
  ]);

async function build(master: string, cut: (typeof CUTS)[keyof typeof CUTS]) {
  const out = path.join(STAGE, cut.file);
  const size = `scale=${cut.width}:${cut.height}:force_original_aspect_ratio=increase,crop=${cut.width}:${cut.height},fps=30,format=yuv420p`;
  await Promise.all([
    ffmpeg(
      `-i ${INPUT} -an -vf ${size} -c:v libx264 -preset slow -crf 27 -movflags +faststart`,
      master,
      `${out}.mp4`,
    ),
    ffmpeg(
      `-i ${INPUT} -an -vf ${size} -c:v libsvtav1 -preset 5 -crf 40 -g 300`,
      master,
      `${out}.webm`,
    ),
    ffmpeg(
      `-i ${INPUT} -frames:v 1 -vf ${size},scale=${cut.poster}:-2 -c:v libwebp -quality 76 -compression_level 6`,
      master,
      `${out}.webp`,
    ),
    // Smaller than the WebP, for browsers that read it. The colour tags keep the pink the pink.
    ffmpeg(
      `-i ${INPUT} -frames:v 1 -vf ${size},scale=${cut.poster}:-2:out_color_matrix=bt601:out_range=pc,format=yuvj420p -c:v libaom-av1 -still-picture 1 -crf 32 -cpu-used 4 -color_primaries bt709 -color_trc iec61966-2-1 -colorspace smpte170m -color_range pc`,
      master,
      `${out}.avif`,
    ),
  ]);
  const probe = "ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1";
  const seconds = Number(await run([...probe.split(" "), `${out}.mp4`]));
  const files: Record<string, string> = {};
  for (const type of ["mp4", "webm", "webp", "avif"]) {
    const hash = new Bun.CryptoHasher("sha256");
    hash.update(await Bun.file(`${out}.${type}`).arrayBuffer());
    files[`${cut.file}.${type}`] = hash.digest("hex").slice(0, 16);
  }
  return { seconds: Math.round(seconds), files };
}

const [wide, tall] = process.argv.slice(2);
if (!wide) {
  console.error("Usage: bun run recording <wide 16:9 video> [tall 4:5 video]");
  process.exit(1);
}

const [first, second] = await Promise.all([
  build(path.resolve(wide), CUTS.wide),
  build(path.resolve(tall ?? wide), CUTS.tall),
]);
const manifest = {
  recordedOn: new Date().toISOString().slice(0, 10),
  seconds: first.seconds,
  files: { ...first.files, ...second.files },
};
await Bun.write(
  path.join(APP, "lib/generated-recording.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
for (const name of Object.keys(manifest.files)) {
  console.log(name, `${Math.round(Bun.file(path.join(STAGE, name)).size / 1024)} KB`);
}
