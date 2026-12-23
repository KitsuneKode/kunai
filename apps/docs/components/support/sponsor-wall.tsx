import type { Sponsor } from "@/lib/sponsors";

import { SponsorFace } from "./sponsor-face";

/** Everyone who asked to be listed, companies first. */
export function SponsorWall({ sponsors }: { readonly sponsors: readonly Sponsor[] }) {
  const groups = [
    { label: "Companies", list: sponsors.filter((sponsor) => sponsor.tier !== "lantern") },
    { label: "People", list: sponsors.filter((sponsor) => sponsor.tier === "lantern") },
  ];
  return groups.map(({ label, list }) =>
    list.length > 0 ? (
      <ul key={label} className="actions" aria-label={label}>
        {list.map((sponsor) => (
          <li key={sponsor.name}>
            <SponsorFace sponsor={sponsor} />
          </li>
        ))}
      </ul>
    ) : null,
  );
}
