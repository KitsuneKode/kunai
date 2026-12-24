import { type Sponsor, sponsorsFor } from "@/lib/sponsors";
import { SUPPORT_PATH } from "@/lib/support";
import Link from "next/link";

import { SponsorFace } from "./sponsor-face";

/** The home page's word for sponsors, and their logos once there are any. */
export function SponsorStrip({
  sponsors = sponsorsFor("home"),
}: {
  readonly sponsors?: readonly Sponsor[];
}) {
  return (
    <section className="band strip" aria-labelledby="sponsors">
      <div className="band__in">
        <h2 id="sponsors" className="big big--2">
          Help keep streams working
        </h2>
        <div>
          <p>
            A change to one site can stop an episode from playing. Sponsorship helps pay for fixes
            and testing.
          </p>
          <p>
            <Link className="link" href={SUPPORT_PATH}>
              See where your name or logo can appear
            </Link>
          </p>
        </div>
        {sponsors.length > 0 ? (
          <ul>
            {sponsors.map((sponsor) => (
              <li key={sponsor.name}>
                <SponsorFace sponsor={sponsor} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
