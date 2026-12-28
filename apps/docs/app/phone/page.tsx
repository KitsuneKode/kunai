import { Phones } from "@/components/home/phones";
import { JsonLd } from "@/components/layout/json-ld";
import { PageHead } from "@/components/layout/page-head";
import { ANDROID_APP_URL } from "@/lib/install-commands";
import { pageBreadcrumbJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const dynamic = "force-static";

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai on your iPhone or Android phone | Free",
  absoluteTitle: true,
  description:
    "Put Kunai on your iPhone or Android phone in a few taps. Watch films, series and anime and go on where you stopped. Free, without a computer or an account.",
  socialDescription: "Films, series and anime on your phone. Free, without a computer.",
  path: "/phone",
});

type Step = {
  readonly title: string;
  readonly after: ReactNode;
  readonly href?: string;
  readonly tap?: string;
};

/** Each step has one thing to tap, and what the phone shows after it. */
const IPHONE: readonly Step[] = [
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
  {
    title: "Put it on your Home Screen",
    after: "The next page has Kunai's own icon and shows which two buttons to tap.",
    href: "/phone/open",
    tap: "Get the icon",
  },
];

const ANDROID: readonly Step[] = [
  {
    title: "Download the app",
    after: "Open this page on the phone. If the browser asks whether to keep the file, keep it.",
    href: ANDROID_APP_URL,
    tap: "Download for Android",
  },
  {
    title: "Install it",
    after: (
      <>
        Open the file when it is there. Android asks once whether your browser may install apps.
        Allow it, go back and tap <b>Install</b>. You can turn that off again afterwards, in
        Android's settings under <b>Install unknown apps</b>.
      </>
    ),
  },
];

function Steps({ steps }: { readonly steps: readonly Step[] }) {
  return (
    <ol className="rows taps">
      {steps.map(({ title, after, href, tap }) => (
        <li key={title}>
          <h3>{title}</h3>
          <p>{after}</p>
          {href ? (
            <a href={href} className="button button--ink">
              {tap}
            </a>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export default function PhonePage() {
  return (
    <main id="content">
      <JsonLd data={pageBreadcrumbJsonLd("Kunai on your phone", "/phone")} />
      <PageHead color="films" title="Kunai on your phone">
        <p className="lead">
          Films, series and anime, without a computer or an account. Open this page on the phone.
        </p>
      </PageHead>

      <section className="band" aria-label="Install">
        <div className="band__in setup">
          <div className="setup__steps">
            <p className="scan">
              <img src="/phone-qr.svg" alt="" width="104" height="104" />
              <span>
                Reading this on a computer? Point the phone&apos;s camera at the code to open this
                page there.
              </span>
            </p>
            <div>
              <h2 id="iphone" className="big big--2 sub">
                On an iPhone
              </h2>
              <p>Use Safari. You need iOS 17.1 or newer.</p>
              <Steps steps={IPHONE} />
            </div>
            <div>
              <h2 id="android" className="big big--2 sub">
                On Android
              </h2>
              <p>
                <b>Watch without an APK.</b> Run <code>kunai serve --wifi</code> on your computer.
                Scan the terminal’s QR code with your phone on the same Wi-Fi. Leave the computer
                running while you watch.
              </p>
              <Link href="/docs/users/phone" className="link">
                Connect in your browser
              </Link>
              <p>
                To watch without a computer, install the app on Android 9 or newer with 64-bit ARM.
              </p>
              <Steps steps={ANDROID} />
            </div>
          </div>
          <Phones />
        </div>
      </section>

      <section className="band" aria-labelledby="more" style={{ paddingTop: 0 }}>
        <div className="band__in">
          <h2 id="more" className="big big--2 sub">
            Good to know
          </h2>
          <ul className="rows">
            <li>
              <h3>What you were watching, on the iPhone Home Screen</h3>
              <p>Add a Scriptable widget, hold it, tap Edit Widget and choose Kunai.</p>
            </li>
            <li>
              <h3>Is it safe?</h3>
              <p>
                Apple reviews Scriptable, but neither Apple nor Google has reviewed Kunai. On an
                iPhone, it never asks for your photos, contacts or location. The Android app can use
                the internet and keep a video playing, nothing more. Your history is kept on the
                phone.
              </p>
              <a href="https://github.com/KitsuneKode/kunai" className="link">
                Read the code
              </a>
            </li>
            <li>
              <h3>Updates</h3>
              <p>
                On an iPhone, Kunai fetches a newer version when you close it. On Android, download
                it here again. What you watched stays. Each update is signed, and the phone refuses
                one that was changed on the way.
              </p>
            </li>
            <li>
              <h3>An older phone</h3>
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
