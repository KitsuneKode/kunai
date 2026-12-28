import {
  fetchStremioManifest,
  inspectStremioAddonManifest,
  parsePastedStremioAddonUrl,
  type StremioAddonManifestInspection,
  type StremioAddonRef,
} from "@kunai/providers/stremio-addon";
import { ProviderHttpError, type ProviderRuntimeContext } from "@kunai/types";

export type InspectPastedStremioAddonResult =
  | {
      readonly ok: true;
      readonly addon: StremioAddonRef;
      readonly manifestName: string;
      readonly inspection: StremioAddonManifestInspection;
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Parse a pasted addon address, fetch its manifest over the guarded HTTPS
 * transport, and return a one-line capability summary without ever surfacing
 * the full URL (which may carry an account token).
 */
export async function inspectPastedStremioAddon(
  input: string,
  options: {
    readonly signal?: AbortSignal;
    readonly context?: ProviderRuntimeContext;
    readonly resolveAddresses?: (host: string) => Promise<readonly string[]>;
  } = {},
): Promise<InspectPastedStremioAddonResult> {
  const parsed = parsePastedStremioAddonUrl(input);
  if (!parsed.ok) return parsed;
  const context: ProviderRuntimeContext = options.context ?? {
    now: () => new Date().toISOString(),
    signal: options.signal,
  };
  try {
    const manifest = await fetchStremioManifest(parsed.addon, {
      context,
      signal: options.signal,
      resolveAddresses: options.resolveAddresses,
    });
    const inspection = inspectStremioAddonManifest(manifest, parsed.addon);
    return {
      ok: true,
      addon: parsed.addon,
      manifestName: inspection.displayName,
      inspection,
    };
  } catch (error) {
    if (options.signal?.aborted) {
      return { ok: false, reason: "Cancelled." };
    }
    const reason =
      error instanceof ProviderHttpError ? error.message : "The source could not be reached.";
    return { ok: false, reason };
  }
}
