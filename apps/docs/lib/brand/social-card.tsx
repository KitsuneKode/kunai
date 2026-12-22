import generatedMascot from "@/lib/generated-mascot.json";
import { ImageResponse } from "next/og";

import socialAssets from "./social-assets.json";

export const SOCIAL_SIZE = { width: 1200, height: 630 } as const;

const DISPLAY = Uint8Array.from(Buffer.from(socialAssets.font, "base64")).buffer;

/** The longest line that still fits at each size, largest first. */
const HEADLINE_SIZES = [
  { upTo: 13, px: 108 },
  { upTo: 17, px: 88 },
  { upTo: 22, px: 68 },
] as const;

export function headlineSize(lines: readonly string[]): number {
  const longest = Math.max(...lines.map((line) => line.length));
  return HEADLINE_SIZES.find((size) => longest <= size.upTo)?.px ?? 56;
}

type SocialCard = {
  readonly headline: readonly string[];
  readonly line: string;
};

/**
 * What a Kunai link looks like in a chat: the lantern sea, a few large words and
 * one line. It is read at thumbnail size, so anything smaller is left out.
 */
export function socialCard({ headline, line }: SocialCard): ImageResponse {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        position: "relative",
        padding: "56px 64px",
        background: "#090a2a",
        color: "#fff1d6",
      }}
    >
      <img
        src={socialAssets.art}
        alt=""
        width={1200}
        height={630}
        style={{ position: "absolute", top: 0, left: 0 }}
      />
      <div
        style={{
          display: "flex",
          position: "absolute",
          top: 0,
          left: 0,
          width: 1200,
          height: 630,
          background: "linear-gradient(90deg, #090a2af2, #090a2ab0 55%, #090a2a00 92%)",
        }}
      />
      <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
        {generatedMascot.mascotDataUrl ? (
          <img src={generatedMascot.mascotDataUrl} alt="" width={72} height={72} />
        ) : null}
        <div style={{ display: "flex", fontFamily: "Dela Gothic One", fontSize: 38 }}>Kunai</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {headline.map((text) => (
          <div
            key={text}
            style={{
              display: "flex",
              fontFamily: "Dela Gothic One",
              fontSize: headlineSize(headline),
              lineHeight: 1.08,
            }}
          >
            {text}
          </div>
        ))}
        <div
          style={{ display: "flex", marginTop: 26, maxWidth: 780, fontSize: 32, lineHeight: 1.35 }}
        >
          {line}
        </div>
      </div>
    </div>,
    { ...SOCIAL_SIZE, fonts: [{ name: "Dela Gothic One", data: DISPLAY, style: "normal" }] },
  );
}
