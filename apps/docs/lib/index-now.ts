/** What https://www.indexnow.org/documentation asks for: which pages changed, and proof of ownership. */
export type IndexNowRequest = {
  readonly host: string;
  readonly key: string;
  readonly keyLocation: string;
  readonly urlList: readonly string[];
};

const KEY = /^[A-Za-z0-9-]{8,128}$/;

/** The pages of a sitemap that changed on or after a day. A page without a date is left out. */
export function changedSince(sitemapXml: string, since: Date): readonly string[] {
  return [...sitemapXml.matchAll(/<url>([\s\S]*?)<\/url>/g)].flatMap(([, entry = ""]) => {
    const url = entry.match(/<loc>([^<]+)<\/loc>/)?.[1];
    const changed = entry.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1];
    return url && changed && new Date(changed) >= since ? [url] : [];
  });
}

export function indexNowRequest(
  siteUrl: string,
  key: string,
  urlList: readonly string[],
): IndexNowRequest {
  if (!KEY.test(key)) {
    throw new Error("INDEXNOW_KEY must be 8 to 128 letters, digits or dashes");
  }
  return {
    host: new URL(siteUrl).host,
    key,
    keyLocation: `${siteUrl}/indexnow-key.txt`,
    urlList,
  };
}
