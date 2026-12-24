import type { TierId } from "@/lib/sponsors";

const WHERE = {
  moon: "The home page, just above the questions.",
  boat: "The README on GitHub, under the install commands.",
  lantern: "This page.",
} satisfies Record<TierId, string>;

/**
 * How a placement looks, with a company that does not exist.
 *
 * "Example Co" is drawn in the same place and size a real logo gets, and the
 * caption says it is an example, so nobody takes it for a sponsor.
 */
export function Placement({ tier }: { readonly tier: TierId }) {
  return (
    <figure>
      <div className="mock">
        {tier === "moon" ? (
          <>
            <b>Help keep streams working</b>
            <ul>
              <li className="logo">Example Co</li>
              <li className="logo logo--dim">Another one</li>
            </ul>
          </>
        ) : null}
        {tier === "boat" ? (
          <>
            <b>Kunai</b>
            <p>Watch films, series, anime and YouTube from your terminal.</p>
            <ul>
              <li className="logo">Example Co</li>
            </ul>
          </>
        ) : null}
        {tier === "lantern" ? (
          <>
            <b>Sponsors</b>
            <ul>
              <li className="logo">Your name</li>
              <li className="logo logo--dim">Someone else</li>
            </ul>
          </>
        ) : null}
      </div>
      <figcaption>Example. {WHERE[tier]}</figcaption>
    </figure>
  );
}
