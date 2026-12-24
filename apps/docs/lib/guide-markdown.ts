import { guideText } from "./guide-text";
import { docsCanonicalUrl } from "./site";
import type { source } from "./source";

type Guide = ReturnType<typeof source.getPages>[number];

/** Where a guide's plain Markdown lives: the page's own address with `.md` after it. */
export const markdownPath = (pageUrl: string): string => `${pageUrl}.md`;

/** One guide as Markdown, with the address of the page people read. */
export async function guideMarkdown(page: Guide): Promise<string> {
  const text = guideText(await page.data.getText("raw"));
  return `# ${page.data.title}\n\n${docsCanonicalUrl(page.url)}\n\n${page.data.description}\n\n${text}\n`;
}
