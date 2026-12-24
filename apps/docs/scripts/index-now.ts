/**
 * Tell the search engines that use IndexNow which pages changed.
 *
 *   bun run indexnow                      list the pages that changed in the last 7 days
 *   bun run indexnow --since 2026-12-01   list them from another day
 *   bun run indexnow --send               send that list
 *
 * Run it after a deploy. It needs INDEXNOW_KEY to be the same here and on the
 * site, which serves it at /indexnow-key.txt.
 */
import { changedSince, indexNowRequest } from "../lib/index-now";
import { docsSiteUrl } from "../lib/site";

const WEEK_MS = 7 * 86_400_000;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const sinceAt = args.indexOf("--since");
  const since = sinceAt === -1 ? new Date(Date.now() - WEEK_MS) : new Date(args[sinceAt + 1] ?? "");
  if (Number.isNaN(since.getTime())) throw new Error("--since needs a day, such as 2026-12-01");

  const sitemap = await fetch(`${docsSiteUrl}/sitemap.xml`);
  if (!sitemap.ok) throw new Error(`the sitemap answered ${sitemap.status}`);
  const urls = changedSince(await sitemap.text(), since);
  console.log(urls.join("\n") || "Nothing changed.");

  if (args.includes("--send") && urls.length > 0) {
    const answer = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(
        indexNowRequest(docsSiteUrl, process.env.INDEXNOW_KEY?.trim() ?? "", urls),
      ),
    });
    if (!answer.ok) throw new Error(`IndexNow answered ${answer.status}: ${await answer.text()}`);
    console.log(`Sent ${urls.length} pages.`);
  }
}

await main();
