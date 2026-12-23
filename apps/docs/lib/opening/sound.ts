import type { SmallSound } from "@kunai/design/opening";

import type { ScoreReply, ScoreRequest } from "./score.worker";

/**
 * The opening's sound in a browser. Nothing is fetched: the score is written out
 * on the visitor's own machine, by the same code the terminal uses.
 */
export type Sound = {
  /** Starts the score. Resolves with its clock, or null when there will be no sound. */
  readonly opening: () => Promise<(() => number) | null>;
  /** Fades the score out, for someone who skipped ahead. */
  readonly endOpening: () => void;
  readonly play: (kind: SmallSound, step?: number) => void;
  readonly mute: (muted: boolean) => void;
  readonly close: () => void;
};

/** The film waits this long for its sound, then starts without it. */
const PATIENCE_MS = 2500;

/** Must be made inside a click: that is what lets a browser play it. */
export function createSound(context: AudioContext): Sound {
  const worker = new Worker(new URL("./score.worker.ts", import.meta.url), { type: "module" });
  const out = context.createGain();
  out.connect(context.destination);
  const waiting = new Map<number, (buffer: AudioBuffer | null) => void>();
  const known = new Map<string, Promise<AudioBuffer | null>>();
  let asked = 0;
  let score: { readonly node: AudioBufferSourceNode; readonly gain: GainNode } | null = null;
  let closed = false;

  worker.addEventListener("message", ({ data }: MessageEvent<ScoreReply>) => {
    const answer = waiting.get(data.id);
    waiting.delete(data.id);
    context.decodeAudioData(data.file).then(answer, () => answer?.(null));
  });
  worker.addEventListener("error", () => {
    for (const answer of waiting.values()) answer(null);
    waiting.clear();
  });

  const write = (kind: ScoreRequest["kind"], step = 0): Promise<AudioBuffer | null> => {
    const key = `${kind}${step}`;
    const made =
      known.get(key) ??
      new Promise<AudioBuffer | null>((resolve) => {
        asked += 1;
        waiting.set(asked, resolve);
        const request: ScoreRequest = { id: asked, kind, step };
        worker.postMessage(request, []);
      });
    known.set(key, made);
    return made;
  };

  const start = (buffer: AudioBuffer) => {
    const node = context.createBufferSource();
    const gain = context.createGain();
    node.buffer = buffer;
    node.connect(gain).connect(out);
    node.start();
    return { node, gain };
  };

  return {
    async opening() {
      const buffer = await Promise.race([
        write("opening"),
        new Promise<null>((resolve) => setTimeout(resolve, PATIENCE_MS, null)),
      ]);
      if (!buffer || closed || context.state !== "running") return null;
      score = start(buffer);
      // What is heard now left the program this long ago.
      const late = context.outputLatency || context.baseLatency || 0;
      const from = context.currentTime + late;
      // Written ahead, so the first press answers at once.
      for (const step of [0, 1, 2]) void write("move", step);
      void write("choose");
      return () => context.currentTime - from;
    },
    endOpening() {
      if (!score) return;
      score.gain.gain.setTargetAtTime(0, context.currentTime, 0.22);
      score.node.stop(context.currentTime + 1.4);
      score = null;
    },
    play(kind, step = 0) {
      void write(kind, step).then((buffer) => {
        if (buffer && !closed) start(buffer);
        return undefined;
      });
    },
    mute(muted) {
      out.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, 0.03);
    },
    close() {
      closed = true;
      worker.terminate();
      out.gain.setTargetAtTime(0, context.currentTime, 0.08);
      setTimeout(() => void context.close().catch(() => {}), 500);
    },
  };
}
