import { type Sponsor, sponsorsFor } from "@/lib/sponsors";
import { SUPPORT_PATH } from "@/lib/support";
import Link from "next/link";

import { SponsorFace } from "./sponsor-face";

/** One quiet line of logos on the home page, and the place kept for the next one. */
export function SponsorStrip({
  sponsors = sponsorsFor("home"),
}: {
  readonly sponsors?: readonly Sponsor[];
}) {
  return (
    <section className="stage-in stage-strip" aria-labelledby="sponsors">
      <div>
        <h2 id="sponsors">Free, and kept working by sponsors</h2>
        <p>Streaming sites change often. Sponsors pay for the time it takes to keep up.</p>
      </div>
      <ul>
        {sponsors.map((sponsor) => (
          <li key={sponsor.name}>
            <SponsorFace sponsor={sponsor} />
          </li>
        ))}
        <li>
          <Link className="stage-slot" href={SUPPORT_PATH}>
            Your logo here
          </Link>
        </li>
      </ul>
    </section>
  );
}
