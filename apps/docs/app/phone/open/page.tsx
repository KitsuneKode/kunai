import { buildPageMetadata } from "@/lib/page-metadata";
import type { Metadata } from "next";
import Link from "next/link";

import { OpenKunai } from "./open-kunai";

export const dynamic = "force-static";

/** Safari keeps this page's icon and name, and starts it without its own bars. */
export const metadata: Metadata = {
  ...buildPageMetadata({
    title: "Kunai",
    absoluteTitle: true,
    description: "Puts Kunai on the Home Screen of your iPhone, with its own icon.",
    path: "/phone/open",
    noindex: true,
  }),
  appleWebApp: { title: "Kunai", statusBarStyle: "black-translucent" },
  other: { "apple-mobile-web-app-capable": "yes" },
};

export default function OpenPage() {
  return (
    <main id="content" className="to-home">
      <img src="/apple-icon" alt="" width="120" height="120" />
      <div className="to-home__steps">
        <h1 className="big big--2">Put Kunai on your Home Screen</h1>
        <ol>
          <li>
            Tap <b>Share</b> in Safari. If you don&apos;t see it, tap the three dots first.
          </li>
          <li>
            Choose <b>Add to Home Screen</b>, then <b>Add</b>.
          </li>
        </ol>
        <p>The icon opens Kunai. If your iPhone asks to open Scriptable, tap Open.</p>
        <p>
          Already have a Kunai icon made with Shortcuts? Remove it and use this one. iOS stops what
          a Shortcut starts, and then nothing plays.
        </p>
        <Link href="/phone" className="link">
          Don&apos;t have Kunai yet?
        </Link>
      </div>
      <OpenKunai />
    </main>
  );
}
