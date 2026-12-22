import { WorkshopShowcase } from "@/components/home/workshop-showcase";
import { stagePicture } from "@/components/stage/art";
import { Lantern } from "@/components/support/lantern";
import { SponsorWall } from "@/components/support/sponsor-wall";
import { buildPageMetadata } from "@/lib/page-metadata";
import { SPONSOR_FUNDS, SPONSOR_PROMISES, SPONSOR_URL, sponsors, supportWays } from "@/lib/support";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

export const dynamic = "force-static";

export const metadata: Metadata = buildPageMetadata({
  title: "Support Kunai: sponsor the project or help in other ways",
  absoluteTitle: true,
  description:
    "Kunai is free and MIT licensed. See what sponsorship pays for, who backs the project, and the free ways to help: report a broken source, star the repository, or contribute.",
  socialDescription:
    "Kunai is free and MIT licensed. Sponsor the project, or help by reporting a broken source or contributing.",
  path: "/support",
});

export default function SupportPage() {
  return (
    <main className="stage">
      <section className="stage-sea" data-lit={sponsors.length > 0 ? "" : undefined}>
        <picture className="stage-sea__art">
          <img src={stagePicture("lantern", "wide")} alt="" fetchPriority="high" />
        </picture>
        <div className="stage-in">
          <div>
            <h1>Help keep Kunai working</h1>
            <p>Streaming sites change often. Keeping up with them takes regular work.</p>
            <a
              className="stage-button"
              data-light=""
              href={SPONSOR_URL}
              target="_blank"
              rel="noreferrer noopener"
            >
              Sponsor on GitHub
              <b className="sr-only"> (opens in a new tab)</b>
            </a>
          </div>
          <Lantern />
        </div>
      </section>

      <section className="stage-in stage-section stage-funds" aria-labelledby="funds">
        <div className="stage-head">
          <h2 id="funds">Where the money goes</h2>
          {SPONSOR_PROMISES.map((promise) => (
            <p key={promise}>{promise}</p>
          ))}
        </div>
        <ul>
          {SPONSOR_FUNDS.map((item) => (
            <li key={item.title}>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="stage-in" aria-labelledby="sponsors">
        <div className="stage-head">
          <h2 id="sponsors">Sponsors</h2>
          <SponsorWall sponsors={sponsors} />
        </div>
      </section>

      <section className="stage-in stage-section" id="other-ways" aria-labelledby="ways">
        <div className="stage-head">
          <h2 id="ways">Help without paying</h2>
        </div>
        <ul className="stage-ways">
          {supportWays().map((way) => (
            <li key={way.title}>
              <h3>{way.title}</h3>
              <p>{way.body}</p>
              {way.external ? (
                <a href={way.href} target="_blank" rel="noreferrer noopener">
                  {way.cta}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <Link href={way.href}>{way.cta}</Link>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="stage-in" aria-labelledby="workshop">
        <div className="stage-head">
          <h2 id="workshop">More from the same maker</h2>
        </div>
        <Suspense fallback={null}>
          <WorkshopShowcase />
        </Suspense>
      </section>
    </main>
  );
}
