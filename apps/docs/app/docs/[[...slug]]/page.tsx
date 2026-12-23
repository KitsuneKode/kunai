import { DocsStatusBadge } from "@/components/docs/docs-status-badge";
import { RelatedDocLinks } from "@/components/docs/related-doc-links";
import { docColor } from "@/lib/doc-color";
import { navGroupForHref } from "@/lib/doc-page-nav";
import { docsEditUrl } from "@/lib/docs-github";
import {
  breadcrumbListJsonLd,
  faqPageJsonLd,
  serializeJsonLd,
  techArticleJsonLd,
} from "@/lib/json-ld";
import { buildPageMetadata, docsOgImagePath } from "@/lib/page-metadata";
import { docsCanonicalUrl } from "@/lib/site";
import { source } from "@/lib/source";
import { troubleshootingFaqEntries } from "@/lib/troubleshooting-faq";
import { useMDXComponents } from "@/mdx-components";
import {
  DocsBody,
  DocsPage,
  EditOnGitHub,
  PageLastUpdate,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

type PageProps = {
  readonly params: Promise<{ readonly slug?: string[] }>;
};

export const dynamic = "force-static";
export const dynamicParams = false;

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const page = source.getPage((await params).slug);
  if (!page) notFound();

  return buildPageMetadata({
    title: page.data.searchTitle ?? page.data.title,
    absoluteTitle: page.data.searchTitle !== undefined,
    description: page.data.description ?? "",
    path: page.url,
    type: "article",
    // A card that names this page, so a share of "Troubleshooting" and a share
    // of "CLI reference" no longer unfurl identically.
    socialImageUrl: docsOgImagePath(page.url),
  });
}

function readLastModified(pageData: { readonly lastModified?: Date }): Date | undefined {
  const value = pageData.lastModified;
  return value instanceof Date ? value : undefined;
}

export default async function Page({ params }: PageProps) {
  const page = source.getPage((await params).slug);
  if (!page) notFound();

  const MDX = page.data.body;
  const components = useMDXComponents();
  const editUrl = docsEditUrl(page.path);
  const lastModified = readLastModified(page.data);
  const isIndexHub = page.path === "index.mdx" || page.path.endsWith("/index.mdx");
  const pageStatus = page.data.status;
  const navGroup = navGroupForHref(page.url);
  const articleJsonLd = techArticleJsonLd({
    title: page.data.title,
    description: page.data.description ?? "Kunai documentation",
    url: docsCanonicalUrl(page.url),
    ...(lastModified ? { dateModified: lastModified.toISOString() } : {}),
  });
  const breadcrumbJsonLd = breadcrumbListJsonLd([
    { name: "Kunai", url: docsCanonicalUrl("/") },
    { name: "Docs", url: docsCanonicalUrl("/docs") },
    ...(page.url === "/docs" ? [] : [{ name: page.data.title, url: docsCanonicalUrl(page.url) }]),
  ]);
  const faqJsonLd =
    page.data.info.path === "users/troubleshooting.mdx"
      ? faqPageJsonLd(troubleshootingFaqEntries)
      : null;

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(articleJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(breadcrumbJsonLd) }}
      />
      {faqJsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqJsonLd) }}
        />
      ) : null}
      <DocsPage
        className={isIndexHub ? "kunai-docs-index" : undefined}
        toc={page.data.toc}
        tableOfContent={{
          style: "clerk",
        }}
        tableOfContentPopover={{
          style: "clerk",
        }}
      >
        <header className="guide-head" data-kind={docColor(page.url, navGroup ?? "overview")}>
          <h1>{page.data.title}</h1>
          <p>{page.data.description}</p>
        </header>
        <div className="not-prose flex items-center justify-between gap-4">
          <DocsStatusBadge status={pageStatus} />
          <div className="ml-auto">
            <ViewOptionsPopover githubUrl={editUrl} markdownUrl={`${page.url}.md`} />
          </div>
        </div>
        <DocsBody>
          <MDX components={components} />
        </DocsBody>
        {navGroup ? <RelatedDocLinks group={navGroup} currentHref={page.url} /> : null}
        <div className="not-prose border-fd-border mt-8 flex flex-wrap items-center justify-between gap-4 border-t pt-6">
          <EditOnGitHub href={editUrl} />
          <div className="flex items-center gap-4">
            <Link
              href="/feedback"
              className="text-fd-muted-foreground hover:text-fd-foreground text-sm transition-colors"
            >
              Report an issue or give feedback
            </Link>
            {lastModified ? <PageLastUpdate date={lastModified} /> : null}
          </div>
        </div>
      </DocsPage>
    </>
  );
}
