import { openingScore, smallSound, type SmallSound } from "@kunai/design/opening";

export type ScoreRequest = {
  readonly id: number;
  readonly kind: "opening" | SmallSound;
  readonly step: number;
};
export type ScoreReply = { readonly id: number; readonly file: ArrayBuffer };

// The score is arithmetic over a few hundred thousand samples, so it is worked
// out here and the page never waits for it.
addEventListener("message", ({ data }: MessageEvent<ScoreRequest>) => {
  const file = data.kind === "opening" ? openingScore() : smallSound(data.kind, data.step);
  postMessage({ id: data.id, file: file.buffer } satisfies ScoreReply, { transfer: [file.buffer] });
});
