import type { Metadata } from "next";

/** The tag Bing Webmaster Tools looks for. Next has no name of its own for it. */
const BING_TAG = "msvalidate.01";

/**
 * Proof of ownership for Google Search Console and Bing Webmaster Tools.
 *
 * Both hand out a code to put in a meta tag. Set it on the deployment and build
 * again; with no code there is no tag.
 */
export function siteVerification(
  env: Record<string, string | undefined>,
): Metadata["verification"] | undefined {
  const google = env.GOOGLE_SITE_VERIFICATION?.trim();
  const bing = env.BING_SITE_VERIFICATION?.trim();
  if (!google && !bing) return undefined;
  const verification: NonNullable<Metadata["verification"]> = {};
  if (google) verification.google = google;
  if (bing) verification.other = { [BING_TAG]: bing };
  return verification;
}
