import { guideMarkdown } from "@/lib/guide-markdown";
import { source } from "@/lib/source";
import { SUMMARY } from "@/lib/summary";

export const dynamic = "force-static";

/** Every guide in one plain file, for people and assistants who want to read it all. */
export async function GET() {
  const contributorsLast = (url: string) => (url.includes("/developer") ? 1 : 0);
  const pages = [...source.getPages()].sort(
    (a, b) => contributorsLast(a.url) - contributorsLast(b.url),
  );
  const guides = await Promise.all(pages.map(guideMarkdown));
  return new Response([`> ${SUMMARY}\n`, ...guides].join("\n---\n\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      // The guides themselves are the pages to find in a search.
      "X-Robots-Tag": "noindex",
    },
  });
}
