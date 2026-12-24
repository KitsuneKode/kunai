import { guideText } from "@/lib/guide-text";
import { docsCanonicalUrl } from "@/lib/site";
import { source } from "@/lib/source";

export const dynamic = "force-static";

/** Every guide in one plain file, for people and assistants who want to read it all. */
export async function GET() {
  const contributorsLast = (url: string) => (url.includes("/developer") ? 1 : 0);
  const pages = [...source.getPages()].sort(
    (a, b) => contributorsLast(a.url) - contributorsLast(b.url),
  );
  const guides = await Promise.all(
    pages.map(async (page) => {
      const text = guideText(await page.data.getText("raw"));
      return `# ${page.data.title}\n\n${docsCanonicalUrl(page.url)}\n\n${page.data.description}\n\n${text}\n`;
    }),
  );
  return new Response(guides.join("\n---\n\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      // The guides themselves are the pages to find in a search.
      "X-Robots-Tag": "noindex",
    },
  });
}
