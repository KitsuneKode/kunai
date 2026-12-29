import { brotliDecompressSync } from "node:zlib";

/** Source imports are plain. Unpack embedded text only when it is requested. */
export function unpackText(assetText: string): string {
  if (!assetText.startsWith("br:")) return assetText;
  return brotliDecompressSync(Buffer.from(assetText.slice(3), "base64")).toString("utf8");
}
