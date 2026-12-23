import type { Sponsor } from "@/lib/sponsors";

import { SponsorFace } from "./sponsor-face";

/** Companies as logos, people as lit lanterns. Takes the list so both states can be tested. */
export function SponsorWall({ sponsors }: { readonly sponsors: readonly Sponsor[] }) {
  const people = sponsors.filter((sponsor) => sponsor.tier === "lantern");
  const companies = sponsors.filter((sponsor) => sponsor.tier !== "lantern");
  return (
    <div className="stage-wall">
      <ul className="stage-wall__logos" aria-label="Companies">
        {companies.map((sponsor) => (
          <li key={sponsor.name}>
            <SponsorFace sponsor={sponsor} />
          </li>
        ))}
        {companies.length === 0 ? (
          <li>
            <span className="stage-slot">Your logo here</span>
          </li>
        ) : null}
      </ul>
      {people.length > 0 ? (
        <ul className="stage-wall__names" aria-label="People">
          {people.map((sponsor) => (
            <li key={sponsor.name}>
              <SponsorFace sponsor={sponsor} />
            </li>
          ))}
        </ul>
      ) : null}
      {sponsors.length === 0 ? <p>No sponsors yet. The first lantern is still waiting.</p> : null}
    </div>
  );
}
