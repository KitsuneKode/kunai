import { homeLogos, type Sponsor } from "@/lib/sponsors";
import { SUPPORT_PATH } from "@/lib/support";
import Link from "next/link";

import { SponsorFace } from "./sponsor-face";

/** The home page's word for sponsors, and their logos once there are any. */
export function SponsorStrip({
  sponsors = homeLogos(Date.now()),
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
            A change to one site can stop an episode from playing. Give once and join the supporters
            wall, or put your company here for a week or a month.
          </p>
          <p>
            <Link className="link" href={SUPPORT_PATH}>
              See every way to support Kunai
            </Link>
          </p>
        </div>
        {sponsors.length > 0 ? (
          <ul aria-label="Sponsors">
            {sponsors.map((sponsor) => (
              <li key={`${sponsor.spot} ${sponsor.name}`}>
                <SponsorFace sponsor={sponsor} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
