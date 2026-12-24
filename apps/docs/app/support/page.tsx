import { JsonLd } from "@/components/layout/json-ld";
import { PageHead } from "@/components/layout/page-head";
import { Placement } from "@/components/support/placement";
import { SponsorWall } from "@/components/support/sponsor-wall";
import { docsGithubDiscussionsUrl } from "@/lib/docs-github";
import { pageBreadcrumbJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import { sponsorsFor, tiers } from "@/lib/sponsors";
import { SPONSOR_FUNDS, SPONSOR_URL, SUPPORT_PATH, supportWays } from "@/lib/support";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const dynamic = "force-static";

export const metadata: Metadata = buildPageMetadata({
  title: "Sponsor Kunai | Help fix streams and test releases",
  absoluteTitle: true,
  description:
    "Support Kunai through GitHub Sponsors. See where your name or logo can appear and how contributions help fix sources, test playback and update guides.",
  socialDescription: "Help fix broken streams and test playback on Linux, macOS and Windows.",
  path: SUPPORT_PATH,
  socialImage: "segment",
});

function Out({
  href,
  className,
  children,
}: {
  readonly href: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <a href={href} className={className} target="_blank" rel="noreferrer noopener">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export default function SupportPage() {
  const listed = sponsorsFor("support");
  return (
    <main id="content">
      <JsonLd data={pageBreadcrumbJsonLd("Sponsor Kunai", SUPPORT_PATH)} />
      <PageHead color="films" print="boat" title="Help keep Kunai playing">
        <p className="lead">
          When a site changes, an episode that played yesterday can stop working. Your support pays
          for the time to find the change, fix it and test playback again.
        </p>
        <div className="actions">
          <Out href={SPONSOR_URL} className="button button--ink">
            Sponsor on GitHub
          </Out>
          <a href="#tiers" className="link">
            See where you would appear
          </a>
        </div>
      </PageHead>

      <section className="band" id="tiers" aria-labelledby="tiers-title">
        <div className="band__in">
          <div className="sub">
            <h2 id="tiers-title" className="big big--2">
              Where sponsors appear
            </h2>
            <p className="lead">
              Give once or monthly on GitHub, and choose the amount there. For a public listing,
              agree on the placement and the amount before you pay.
            </p>
          </div>
          <ul className="places">
            {tiers.toReversed().map((tier) => (
              <li key={tier.id} data-tier={tier.id}>
                <div>
                  <h3>{tier.title}</h3>
                  <p>{tier.gives}</p>
                  <p>{tier.suits}</p>
                </div>
                <Placement tier={tier.id} />
              </li>
            ))}
          </ul>
          <div className="actions" style={{ marginTop: "3rem" }}>
            <Out href={docsGithubDiscussionsUrl()} className="button button--line">
              Ask about a placement
            </Out>
            <p>
              Questions are public, on GitHub Discussions. Names and logos are added by hand, with
              your permission.
            </p>
          </div>
        </div>
      </section>

      {listed.length > 0 ? (
        <section className="band asked" aria-labelledby="sponsors">
          <div className="band__in" style={{ display: "block" }}>
            <h2 id="sponsors" className="big big--2 sub">
              Sponsors
            </h2>
            <SponsorWall sponsors={listed} />
          </div>
        </section>
      ) : null}

      <section className="band" aria-labelledby="funds" style={{ paddingTop: 0 }}>
        <div className="band__in">
          <div className="sub">
            <h2 id="funds" className="big big--2">
              What it pays for
            </h2>
            <p className="lead">Every feature stays free for everyone. There is no paid tier.</p>
          </div>
          <ul className="rows">
            {SPONSOR_FUNDS.map((item) => (
              <li key={item.title}>
                <h3>{item.title}</h3>
                <p>{item.body}</p>
                <Link href={item.proof.href} className="link">
                  {item.proof.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="band" id="other-ways" aria-labelledby="ways" style={{ paddingTop: 0 }}>
        <div className="band__in">
          <h2 id="ways" className="big big--2 sub">
            Help without paying
          </h2>
          <ul className="rows">
            {supportWays().map((way) => (
              <li key={way.title}>
                <h3>{way.title}</h3>
                <p>{way.body}</p>
                {way.external ? (
                  <Out href={way.href} className="link">
                    {way.cta}
                  </Out>
                ) : (
                  <Link href={way.href} className="link">
                    {way.cta}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </main>
  );
}
