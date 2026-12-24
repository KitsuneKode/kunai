---
status: current
lastReviewed: "2026-12-24T07:29:23Z"
---

# Search Console and Bing

> Agent-facing (L3). Never linked from published docs. Users: see `docs/users/`.

Steps for the site owner. Nobody else can do them, because they need the owner's Google,
Microsoft and Vercel accounts. Which page answers which search is in
[search-keywords.md](./search-keywords.md).

## Once: prove the site is yours

1. Open [Search Console](https://search.google.com/search-console), choose **Add property**, then
   **URL prefix**, and enter `https://kunai.kitsunekode.in`.
2. Choose **HTML tag**. Copy only the code inside `content="..."`.
3. In Vercel, open the docs project, then **Settings**, **Environment Variables**. Add
   `GOOGLE_SITE_VERIFICATION` with that code, for Production.
4. Redeploy, then press **Verify** in Search Console. Keep the variable: Google checks again later.
5. For Bing, open [Webmaster Tools](https://www.bing.com/webmasters). It can import the site from
   Search Console. Or add it by hand with its meta tag code in `BING_SITE_VERIFICATION`.

With no code set, the site has no tag (`apps/docs/lib/site-verification.ts`).

## After each deploy that changes pages

1. In `apps/docs`, run `bun run check:site`. It opens every address in the sitemap the way Google
   does and lists what is wrong. Fix that before asking Google to look.
2. In Search Console, open **Sitemaps**, enter `sitemap.xml` and press **Submit**. Once is enough,
   unless it failed: Google tries a failed sitemap for a few days, then stops until you submit again.
3. Optional: `bun run indexnow --send` tells Bing and others. It needs `INDEXNOW_KEY` here and on the
   site. Google does not use IndexNow.

## What a sitemap error means here

| Search Console says            | What it is on this site                                                                                      | Do this                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Couldn't fetch                 | Google could not get `/sitemap.xml` itself. On December 24, 2026 it answered 200, so this is most likely old | Open the address. If it loads, submit it again and wait a day               |
| URLs not accessible            | A listed page answered with an error. Until the fix of December 24, 2026, most pages gave crawlers a 500     | Deploy the fix, run `check:site`, submit again                              |
| URLs not followed              | A listed page redirects                                                                                      | `check:site` names it. List the final address in `apps/docs/app/sitemap.ts` |
| URL not allowed                | A listed address is on another host, for example a wrong `DOCS_SITE_URL`                                     | Fix the variable in Vercel and redeploy                                     |
| Invalid date                   | A date is not W3C format                                                                                     | `bun test test/search-engines.test.ts` in `apps/docs`                       |
| Empty sitemap or parsing error | The build produced no guides                                                                                 | Read the Vercel build log                                                   |
| Temporary error                | A problem at Google                                                                                          | Wait a few hours                                                            |

In **Page indexing**, "Server error (5xx)" is the same fault as "URLs not accessible". After the
deploy, open it and press **Validate fix**. "Excluded by noindex" is right for `/analytics`, `/feedback`, share
links under `/w/`, `.md` copies and withdrawn releases. "Discovered, currently not indexed" is not an
error: Google knows the page and has not taken it yet.

If a page still answers 500 after the deploy, open the function log in Vercel for that address. The
last fault was `sharp` not loading while a page read its share picture. Its exact message is only in
that log.

## Once a month

1. **Page indexing:** any server error, and any guide missing from the indexed ones.
2. **Performance, Queries:** searches with many impressions and few clicks. Rewrite that page's
   `searchTitle` and `description`. Searches with no fitting page go in
   [search-keywords.md](./search-keywords.md).
3. **Core Web Vitals:** it stays empty until enough people visit.
4. **Links:** who links to the site.
5. **Manual actions and Security issues:** both should say there are none.

Give a change a few weeks before you judge it. Verified on a build and on the live site; the owner's
Search Console data was not available when this was written.
