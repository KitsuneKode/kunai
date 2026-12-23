import art from "@/lib/brand/social-art/docs.json";
import { socialCard } from "@/lib/brand/social-card";
import { clipLine, splitHeadline } from "@/lib/brand/split-headline";
import { source } from "@/lib/source";

export const dynamic = "force-static";
export const dynamicParams = false;

/** Characters that fit under the headline on two lines. */
const LINE_BUDGET = 96;

/** One card per docs page, generated at build time from the same list the pages use. */
export function generateStaticParams() {
  return source.generateParams();
}

/**
 * The card shown when a docs page is pasted into Slack, Discord or X.
 *
 * It names the page. The site-wide card said the same thing under every link,
 * so a share of "Troubleshooting" and a share of "CLI
 * reference" were indistinguishable in a chat. The title and description come
 * from the same frontmatter the page renders, so there is no second copy to
 * keep in step.
 *
 * This is a route handler rather than an `opengraph-image` file because Next
 * does not allow that convention beneath a catch-all segment, which is what the
 * docs tree is. The page's metadata points at this path explicitly
 * (`docsOgImagePath`).
 *
 * A slug that resolves to no page still returns the generic card: unfurlers
 * treat a failed image as no image at all.
 */
export async function GET(
  _request: Request,
  { params }: { readonly params: Promise<{ readonly slug?: string[] }> },
) {
  const page = source.getPage((await params).slug);

  return socialCard({
    art,
    headline: splitHeadline(page?.data.title ?? "", "Kunai docs"),
    line: page?.data.description
      ? clipLine(page.data.description, LINE_BUDGET)
      : "How to install and use Kunai.",
  });
}
