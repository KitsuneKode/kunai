import { facePath, sponsorHref, type Sponsor } from "@/lib/sponsors";
import type { ReactNode } from "react";

function SponsorLink({
  sponsor,
  className,
  paid,
  children,
}: {
  readonly sponsor: Sponsor;
  readonly className: string;
  readonly paid: boolean;
  readonly children: ReactNode;
}) {
  const href = sponsorHref(sponsor);
  if (!href) return <span className={className}>{children}</span>;
  return (
    <a
      className={className}
      href={href}
      target="_blank"
      // Search engines ask for paid links to be marked. It changes nothing for a visitor.
      rel={`${paid ? "sponsored" : "nofollow"} noreferrer noopener`}
    >
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** A paid spot: the company's logo, or its name when it sent none. */
export function SponsorFace({ sponsor }: { readonly sponsor: Sponsor }) {
  return (
    <SponsorLink sponsor={sponsor} className="face" paid>
      {sponsor.logo ? (
        <img src={sponsor.logo} alt={sponsor.name} width={200} height={60} loading="lazy" />
      ) : (
        sponsor.name
      )}
    </SponsorLink>
  );
}

/** Someone on the wall: their picture, or their first letter, with the name under it. */
export function BackerFace({ sponsor }: { readonly sponsor: Sponsor }) {
  return (
    <SponsorLink sponsor={sponsor} className="backer" paid={false}>
      {sponsor.github ? (
        <img src={facePath(sponsor.github)} alt="" width={64} height={64} loading="lazy" />
      ) : (
        <i aria-hidden="true">{[...sponsor.name][0]?.toUpperCase()}</i>
      )}
      <span>{sponsor.name}</span>
    </SponsorLink>
  );
}
