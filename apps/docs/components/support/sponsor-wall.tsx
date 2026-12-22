import type { Sponsor } from "@/lib/support";

/** The people who back Kunai, by name. Takes the list so both states can be tested. */
export function SponsorWall({ sponsors }: { readonly sponsors: readonly Sponsor[] }) {
  if (sponsors.length === 0) {
    return <p>No sponsors yet. The first lantern is still waiting.</p>;
  }
  return (
    <ul className="stage-sponsors">
      {sponsors.map((sponsor) => (
        <li key={sponsor.name}>
          {sponsor.url ? (
            <a href={sponsor.url} target="_blank" rel="noreferrer noopener">
              {sponsor.name}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            <span>{sponsor.name}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
