import type { Sponsor } from "@/lib/sponsors";

import { BackerFace } from "./sponsor-face";

/** Everyone who ever gave, in the order they came. */
export function SponsorWall({ sponsors }: { readonly sponsors: readonly Sponsor[] }) {
  return (
    <ul className="wall">
      {sponsors.map((sponsor) => (
        <li key={`${sponsor.spot} ${sponsor.name}`}>
          <BackerFace sponsor={sponsor} />
        </li>
      ))}
    </ul>
  );
}
