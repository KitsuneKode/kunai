import type { SpotId } from "@/lib/sponsors";

const WHERE = {
  wall: "This page, and the README under the logos.",
  week: "The home page, just above the questions.",
  readme: "The README on GitHub, near the end.",
  home: "The home page, just above the questions.",
} satisfies Record<SpotId, string>;

/** Shapes, not faces, so nobody reads the example as people who gave. */
const EXAMPLE_NAMES = ["You", "A friend", "Someone", "Another", "One more"];

/**
 * How a spot looks, with a company that does not exist.
 *
 * "Example Co" is drawn in the same place and size a real logo gets, and the
 * caption says it is an example, so nobody takes it for a sponsor.
 */
export function Placement({ spot }: { readonly spot: SpotId }) {
  return (
    <figure>
      <div className="mock">
        {spot === "wall" ? (
          <>
            <b>The supporters wall</b>
            <ul className="wall">
              {EXAMPLE_NAMES.map((name) => (
                <li key={name}>
                  <span className="backer">
                    <i aria-hidden="true">{name[0]}</i>
                    <span>{name}</span>
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {spot === "week" || spot === "home" ? (
          <>
            <b>Help keep streams working</b>
            <ul>
              <li className="logo">Example Co</li>
              {spot === "home" ? (
                <li className="logo logo--dim">This week&apos;s sponsor</li>
              ) : null}
            </ul>
          </>
        ) : null}
        {spot === "readme" ? (
          <>
            <b>Kunai</b>
            <p>Watch films, series, anime and YouTube from your terminal.</p>
            <ul>
              <li className="logo">Example Co</li>
            </ul>
          </>
        ) : null}
      </div>
      <figcaption>Example. {WHERE[spot]}</figcaption>
    </figure>
  );
}
