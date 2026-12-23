import type { StreamInfo } from "@/domain/types";

/**
 * How good a quality the player may open. A row someone picked by hand may be
 * better than their setting, also when its address died and its twin (same
 * source, same quality) plays instead.
 */
export function qualityLimitFor(
  { providerResolveResult: result }: Pick<StreamInfo, "providerResolveResult">,
  pickedId: string | null | undefined,
  preference: string | undefined,
): string | undefined {
  const row = (id: string | null | undefined) => result?.streams.find((one) => one.id === id);
  const picked = row(pickedId);
  const playing = row(result?.selectedStreamId);
  const kept =
    picked !== undefined &&
    picked.sourceId === playing?.sourceId &&
    picked.qualityLabel === playing?.qualityLabel;
  return kept ? picked.qualityLabel : preference;
}
