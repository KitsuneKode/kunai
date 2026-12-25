import { JsonLd } from "@/components/layout/json-ld";
import { PageHead } from "@/components/layout/page-head";
import { pageBreadcrumbJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const dynamic = "force-static";

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai on your iPhone | Free, without a computer",
  absoluteTitle: true,
  description:
    "Put Kunai on your iPhone in three steps. Watch films, series and anime and go on where you stopped. Free, without a computer or an account.",
  socialDescription: "Films, series and anime on your iPhone. Free, without a computer.",
  path: "/phone",
});

/** Each step has one thing to tap, and what the phone shows after it. */
const STEPS: readonly {
  readonly title: string;
  readonly after: ReactNode;
  readonly href: string;
  readonly tap: string;
}[] = [
  {
    title: "Get Scriptable",
    after:
      "It's a free app from the App Store. Kunai runs inside it. Come back here when you have it.",
    href: "https://apps.apple.com/app/scriptable/id1405459188",
    tap: "Open the App Store",
  },
  {
    title: "Add Kunai",
    after: (
      <>
        Tap <b>Download</b> when Safari asks. Then open the file from Safari&apos;s downloads and
        tap <b>Add to My Scripts</b>. If you see Share first, choose Scriptable there.
      </>
    ),
    href: "/phone/Kunai.scriptable",
    tap: "Add Kunai",
  },
  {
    title: "Open it",
    after: "The first start takes a few seconds, because Kunai is fetched then.",
    href: "scriptable:///run/Kunai",
    tap: "Open Kunai",
  },
];

export default function PhonePage() {
  return (
    <main id="content">
      <JsonLd data={pageBreadcrumbJsonLd("Kunai on your iPhone", "/phone")} />
      <PageHead color="films" print="transmitter" title="Kunai on your iPhone">
        <p className="lead">
          Films, series and anime, without a computer or an account. Open this page in Safari on the
          iPhone. You need iOS 17.1 or newer.
        </p>
      </PageHead>

      <section className="band" aria-labelledby="steps">
        <div className="band__in">
          <h2 id="steps" className="big big--2 sub">
            Three steps
          </h2>
          <ol className="rows taps">
            {STEPS.map(({ title, after, href, tap }) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{after}</p>
                <a href={href} className="button button--ink">
                  {tap}
                </a>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="band" aria-labelledby="more" style={{ paddingTop: 0 }}>
        <div className="band__in">
          <h2 id="more" className="big big--2 sub">
            Good to know
          </h2>
          <ul className="rows">
            <li>
              <h3>An icon on the Home Screen</h3>
              <p>
                In Scriptable, tap the three dots on Kunai, open its settings and choose Add to Home
                Screen.
              </p>
            </li>
            <li>
              <h3>What you were watching, on the Home Screen</h3>
              <p>Add a Scriptable widget, hold it, tap Edit Widget and choose Kunai.</p>
            </li>
            <li>
              <h3>Updates</h3>
              <p>Kunai fetches a newer version when you close it, and uses it the next time.</p>
            </li>
            <li>
              <h3>Android, or an older iPhone</h3>
              <p>Run Kunai on a computer and open it in the phone&apos;s browser.</p>
              <Link href="/docs/users/phone" className="link">
                Watch over your Wi-Fi
              </Link>
            </li>
          </ul>
        </div>
      </section>
    </main>
  );
}
