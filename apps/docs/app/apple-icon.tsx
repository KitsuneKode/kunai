import { KunaiMark } from "@/lib/brand/kunai-mark";
import { kunaiBrand } from "@/lib/brand/tokens";
import generatedMascot from "@/lib/generated-mascot.json";
import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/**
 * The home-screen icon, matching the tab icon.
 *
 * Same reasoning as `icon.tsx`: she is the identity and the blade is the
 * insignia. At 180 there is room for her to be drawn properly rather than
 * squeezed, so she gets the full tile, on ink.
 */
export default function AppleIcon() {
  const mascot = generatedMascot.mascotDataUrl;

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        // She stands on the edge: her shoulders are cut straight, and with room below they float.
        alignItems: mascot.length > 0 ? "flex-end" : "center",
        justifyContent: "center",
        background: kunaiBrand.ink,
      }}
    >
      {mascot.length > 0 ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={mascot}
          alt=""
          width={184}
          height={184}
          style={{ objectFit: "contain", marginBottom: -12 }}
        />
      ) : (
        <KunaiMark size={118} />
      )}
    </div>,
    { ...size },
  );
}
