import { verify } from "node:crypto";

import {
  parseSignedSourcePackManifest,
  sourcePackStatement,
  type SignedSourcePackManifest,
} from "@kunai/providers/pack";
import type { LooseJsonValue } from "@kunai/types";

import { releaseVerificationKey } from "../update/checksum-signature";

export type OpenedSourcePack =
  | { readonly ok: true; readonly signed: SignedSourcePackManifest }
  | { readonly ok: false; readonly reason: string };

/** A pack runs as part of the app, so the release key must have signed it. */
export function openSignedSourcePack(raw: LooseJsonValue, spki: string): OpenedSourcePack {
  const signed = parseSignedSourcePackManifest(raw);
  if (!signed) return { ok: false, reason: "The source update is malformed" };
  const signature = Buffer.from(signed.signature, "base64");
  const statement = Buffer.from(sourcePackStatement(signed.manifest));
  if (
    signature.length !== 64 ||
    !verify(null, statement, releaseVerificationKey(spki), signature)
  ) {
    return { ok: false, reason: "The source update is not signed by Kunai" };
  }
  return { ok: true, signed };
}
