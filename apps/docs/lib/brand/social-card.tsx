import generatedMascot from "@/lib/generated-mascot.json";
import { ImageResponse } from "next/og";

import socialAssets from "./social-assets.json";

export const SOCIAL_SIZE = { width: 1200, height: 630 } as const;
export const SOCIAL_TYPE = "image/jpeg";
export const SOCIAL_TYPE_PNG = "image/png";

const DISPLAY = Uint8Array.from(Buffer.from(socialAssets.font, "base64")).buffer;

const LARGEST = 108;

/**
 * How wide Dela Gothic One sets a letter, in em, rounded up per group.
 * Anything not listed, such as a kanji or an emoji, is allowed the widest.
 */
function letterWidth(letter: string): number {
  if (/[\s.,:;!'’|()[\]ijlI]/.test(letter)) return 0.67;
  if (/[a-ln-vx-z-]/.test(letter)) return 0.76;
  if (/[A-LN-VX-Z0-9&?…]/.test(letter)) return 0.97;
  return 1.12;
}

/** The largest size at which every line stays inside the room the picture leaves. */
export function headlineSize(lines: readonly string[], textWidth: number): number {
  const widest = Math.max(
    ...lines.map((line) => [...line].reduce((sum, letter) => sum + letterWidth(letter), 0)),
  );
  return Math.min(LARGEST, Math.floor(textWidth / widest));
}

/** One of the pictures in `social-art`, and the room it leaves for words. */
type SocialArt = {
  readonly art: string;
  readonly textWidth: number;
  readonly credit?: string;
};

type SocialCard = {
  readonly headline: readonly string[];
  readonly line: string;
  readonly art: SocialArt;
};

/**
 * What a Kunai link looks like in a chat: a picture, a few large words and one
 * line. It is read at thumbnail size, so anything smaller is left out.
 *
 * This one is a PNG, for cards drawn while someone waits. Cards drawn at build
 * time use `socialCard`, which is smaller.
 */
export function socialCardPng({ headline, line, art }: SocialCard): Response {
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
        src={art.art}
        alt=""
        width={1200}
        height={630}
        style={{ position: "absolute", top: 0, left: 0 }}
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
              fontSize: headlineSize(headline, art.textWidth),
              lineHeight: 1.08,
            }}
          >
            {text}
          </div>
        ))}
        <div
          style={{
            display: "flex",
            marginTop: 26,
            maxWidth: Math.min(780, art.textWidth),
            fontSize: 32,
            lineHeight: 1.35,
          }}
        >
          {line}
        </div>
        {art.credit ? (
          <div style={{ display: "flex", marginTop: 22, fontSize: 18, color: "#fff1d6b0" }}>
            {art.credit}
          </div>
        ) : null}
      </div>
    </div>,
    { ...SOCIAL_SIZE, fonts: [{ name: "Dela Gothic One", data: DISPLAY, style: "normal" }] },
  );
}

/**
 * The same card as a JPEG, for pages built ahead of time. ImageResponse only writes
 * PNG, which made a painted card a megabyte, and chat apps leave out a preview that large.
 *
 * `sharp` is loaded here and never at the top of the file. Every page loads the
 * card files to describe its own preview, and on Vercel `sharp` did not load in
 * the server, so pages answered 500 to search engines and to chat apps.
 */
export async function socialCard(card: SocialCard): Promise<Response> {
  const png = socialCardPng(card);
  const { default: sharp } = await import("sharp");
  const jpeg = await sharp(await png.arrayBuffer())
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  const headers = new Headers(png.headers);
  headers.set("content-type", SOCIAL_TYPE);
  headers.delete("content-length");
  return new Response(new Uint8Array(jpeg), { status: png.status, headers });
}
