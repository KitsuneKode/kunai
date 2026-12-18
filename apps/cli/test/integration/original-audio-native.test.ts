import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bundledKunaiMpvBridgePath } from "@/infra/player/kunai-mpv-bridge";
import { toMpvLanguageToken } from "@/infra/player/mpv-stream-http-headers";

import { nativeBinary } from "./helpers/native-binaries";

const mpv = nativeBinary("mpv");
const ffmpeg = nativeBinary("ffmpeg");
const nativeTest = mpv && ffmpeg ? test : test.skip;

async function run(cmd: string[]) {
  const proc = Bun.spawn(cmd, { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 10000 });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`media fixture failed (${code}): ${err}`);
  return out;
}

nativeTest(
  "mpv honors original audio over a default dub and respects explicit track choices",
  async () => {
    if (!mpv || !ffmpeg) return;
    const dir = await mkdtemp(join(tmpdir(), "kunai-audio-"));
    try {
      const clip = join(dir, "audio.mka");
      await run([
        ffmpeg,
        "-nostdin",
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=duration=0.3",
        "-map",
        "0:a",
        "-map",
        "0:a",
        "-c:a",
        "pcm_s16le",
        "-metadata:s:a:0",
        "language=jpn",
        "-metadata:s:a:1",
        "language=eng",
        "-disposition:a:0",
        "original",
        "-disposition:a:1",
        "default",
        clip,
      ]);
      const play = (value: string, ...args: string[]) =>
        run([
          mpv,
          "--no-config",
          "--load-scripts=no",
          "--no-ytdl",
          "--ao=null",
          "--vo=null",
          "--no-input-terminal",
          "--quiet",
          "--script=" + bundledKunaiMpvBridgePath(),
          "--alang=" + toMpvLanguageToken(value, { forSubtitle: false }),
          "--term-playing-msg=KUNAI_AUDIO=${=aid}",
          ...args,
          clip,
        ]);
      expect(await play("original")).toContain("KUNAI_AUDIO=1");
      expect(await play("en")).toContain("KUNAI_AUDIO=2");
      expect(await play("original", "--aid=2")).toContain("KUNAI_AUDIO=2");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  35000,
);
