import { ImageResponse } from "next/og";

import socialAssets from "./social-assets.json";

export const SOCIAL_SIZE = { width: 1200, height: 630 } as const;
export const SOCIAL_TYPE = "image/jpeg";
export const SOCIAL_TYPE_PNG = "image/png";

const font = (base64: string) => Uint8Array.from(Buffer.from(base64, "base64")).buffer;
const FONTS = [
  { name: "Kunai Display", data: font(socialAssets.display), style: "normal" as const },
  { name: "Kunai Sans", data: font(socialAssets.text), style: "normal" as const },
];

const LARGEST = 168;

/**
 * How wide the display face sets a letter, in em, rounded up per group.
 * Anything not listed, such as a kanji or an emoji, is allowed the widest.
 */
function letterWidth(letter: string): number {
  if (/[\s.,:;!'’|()[\]ijlI]/.test(letter)) return 0.32;
  if (/[a-ln-vx-z-]/.test(letter)) return 0.52;
  if (/[A-LN-VX-Z0-9&?…]/.test(letter)) return 0.7;
  return 1;
}

/** The largest size at which the lines fit beside the picture and under the name. */
export function headlineSize(lines: readonly string[], textWidth: number): number {
  const widest = Math.max(
    ...lines.map((line) => [...line].reduce((sum, letter) => sum + letterWidth(letter), 0)),
  );
  return Math.floor(Math.min(LARGEST, textWidth / widest, 330 / lines.length));
}

/** One of the pictures in `social-art`, and the room it leaves for words. */
type SocialArt = {
  readonly art: string;
  readonly textWidth: number;
};

type SocialCard = {
  readonly headline: readonly string[];
  readonly line: string;
  readonly art: SocialArt;
};

/**
 * What a Kunai link looks like in a chat: one field of color, a few large words
 * and a print. It is read at thumbnail size, so anything smaller is left out.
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
        padding: "48px 56px 52px",
        fontFamily: "Kunai Sans",
        color: "#170d14",
      }}
    >
      <img
        src={art.art}
        alt=""
        width={1200}
        height={630}
        style={{ position: "absolute", top: 0, left: 0 }}
      />
      <div style={{ display: "flex", fontFamily: "Kunai Display", fontSize: 60 }}>Kunai</div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        {headline.map((text) => (
          <div
            key={text}
            style={{
              display: "flex",
              fontFamily: "Kunai Display",
              fontSize: headlineSize(headline, art.textWidth),
              letterSpacing: "-0.01em",
              lineHeight: 0.92,
            }}
          >
            {text}
          </div>
        ))}
        <div
          style={{
            display: "flex",
            marginTop: 24,
            maxWidth: art.textWidth - 40,
            fontSize: 31,
            lineHeight: 1.35,
          }}
        >
          {line}
        </div>
      </div>
    </div>,
    { ...SOCIAL_SIZE, fonts: FONTS },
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
