/**
 * Narrow runtime surface for CLI startup and config paths.
 *
 * Does not re-export provider adapter `direct.ts` modules — importing this
 * entry must not evaluate every adapter before lazy subpath loads run.
 */

export {
  clearAnidbCachesForTest,
  fetchAnidbMalId,
  looksLikeAnidbShowId,
  resolveAnidbCurl,
} from "./shared/anidb-identity";
export {
  getActiveProviderHotfixManifest,
  setActiveProviderHotfixManifest,
} from "./shared/hotfix-runtime";
export { describeAllMangaCryptoOverrideProblem } from "./allmanga/crypto";
export {
  canonicalizeManifestPayload,
  isSafeManifestHttpsUrl,
  signProviderManifest,
  verifySignedProviderManifest,
  type ProviderHotfixEntry,
  type ProviderHotfixManifest,
  type SignedProviderManifestEnvelope,
} from "./shared/manifest-bundle";
export { isStremioAddonProviderId } from "./stremio-addon/addon-url";
export { migrateLegacyProviderId } from "./videasy/legacy-migration";
