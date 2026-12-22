import type { Sponsor } from "@/lib/sponsors";

/** A sponsor as they asked to be shown: a logo or a name, linked or not. */
export function SponsorFace({ sponsor }: { readonly sponsor: Sponsor }) {
  const face = sponsor.logo ? (
    <img src={sponsor.logo} alt={sponsor.name} width={200} height={60} loading="lazy" />
  ) : (
    sponsor.name
  );
  if (!sponsor.url) return <span className="stage-sponsor">{face}</span>;
  return (
    <a
      className="stage-sponsor"
      href={sponsor.url}
      target="_blank"
      // Google asks for paid links to be marked; it changes nothing for a visitor.
      rel="sponsored noreferrer noopener"
    >
      {face}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
