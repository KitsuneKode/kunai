import { WorkshopShowcase } from "@/components/home/workshop-showcase";
import { JsonLd } from "@/components/layout/json-ld";
import { stagePicture } from "@/components/stage/art";
import { Scene } from "@/components/stage/scene";
import { Lantern } from "@/components/support/lantern";
import { SponsorWall } from "@/components/support/sponsor-wall";
import { pageBreadcrumbJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import { sceneSlots } from "@/lib/scene-slots";
import { sponsors, sponsorsFor, tiers } from "@/lib/sponsors";
import {
  SPONSOR_FUNDS,
  SPONSOR_PROMISES,
  SPONSOR_URL,
  SUPPORT_PATH,
  supportWays,
} from "@/lib/support";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

export const dynamic = "force-static";

export const metadata: Metadata = buildPageMetadata({
  title: "Sponsor Kunai, or help keep it working for free",
  absoluteTitle: true,
  description:
    "Kunai is free and MIT licensed. See what a person or a company gets for sponsoring it, where the money goes, and the ways to help that cost nothing.",
  socialDescription: "Kunai is free and open source. Light a lantern, or bring your logo.",
  path: SUPPORT_PATH,
  socialImage: "segment",
});

function SponsorButton() {
  return (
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
  );
}

export default function SupportPage() {
  return (
    <main className="stage" id="content">
      <JsonLd data={pageBreadcrumbJsonLd("Support Kunai", SUPPORT_PATH)} />
      <section className="stage-sea" data-lit={sponsors.length > 0 ? "" : undefined}>
        <Scene
          first
          className="stage-sea__art"
          slot={sceneSlots.support}
          art={{ wide: stagePicture("lantern", "wide"), tall: stagePicture("lantern", "tall") }}
        />
        <div className="stage-in">
          <div>
            <h1>Help keep Kunai working</h1>
            <p>Streaming sites change often. Keeping up with them takes regular work.</p>
            <div className="stage-actions">
              <SponsorButton />
              <a href="#tiers">See what sponsors get</a>
            </div>
          </div>
          <Lantern />
        </div>
      </section>

      <section className="stage-in stage-section" id="tiers" aria-labelledby="tiers-title">
        <div className="stage-head">
          <h2 id="tiers-title">Light a lantern, or bring a boat</h2>
          <p>Give once or every month. You choose the amount on GitHub.</p>
        </div>
        <ul className="stage-tiers">
          {tiers.map((tier) => (
            <li key={tier.id} data-tier={tier.id}>
              <img
                src={stagePicture("lantern", "wide")}
                alt=""
                width={1920}
                height={1080}
                loading="lazy"
              />
              <p>{tier.for}</p>
              <h3>{tier.title}</h3>
              <ul>
                {tier.gives.map((gift) => (
                  <li key={gift}>{gift}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <div className="stage-actions">
          <SponsorButton />
          <p>Names and logos are added by hand, and only if you want one.</p>
        </div>
      </section>

      <section className="stage-in" aria-labelledby="sponsors">
        <div className="stage-head">
          <h2 id="sponsors">Sponsors</h2>
        </div>
        <SponsorWall sponsors={sponsorsFor("support")} />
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

      <section className="stage-in" id="other-ways" aria-labelledby="ways">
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

      <section className="stage-in stage-section" aria-labelledby="workshop">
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
