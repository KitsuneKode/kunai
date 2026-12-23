import { guideMarkdown } from "@/lib/guide-markdown";
import { docsCanonicalUrl } from "@/lib/site";
import { source } from "@/lib/source";
import { notFound } from "next/navigation";

export const dynamic = "force-static";
export const dynamicParams = false;

/** `next.config.mjs` answers `/docs/….md` from here, one file for each guide. */
export function generateStaticParams(): { slug: string[] }[] {
  return source.getPages().map((page) => ({ slug: ["docs", ...page.slugs] }));
}

export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly slug: readonly string[] }> },
): Promise<Response> {
  const [, ...slugs] = (await params).slug;
  const page = source.getPage(slugs);
  if (!page) notFound();
  return new Response(await guideMarkdown(page), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      // The same address answers browsers with the page, so a cache must keep the two apart.
      Vary: "Accept",
      Link: `<${docsCanonicalUrl(page.url)}>; rel="canonical"`,
      "X-Robots-Tag": "noindex",
    },
  });
}
