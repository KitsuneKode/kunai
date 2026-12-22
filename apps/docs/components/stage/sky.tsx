import { stagePicture } from "./art";

/**
 * The lantern sea behind the first screen.
 *
 * It arrives the way a picture does in a plain terminal, as coarse blocks, and
 * one diagonal cut brings it to full resolution. All of it is CSS, so it needs
 * no script and never holds one up.
 */
export function Sky() {
  return (
    <div className="stage-sky" aria-hidden="true">
      <picture>
        <source media="(max-width: 860px)" srcSet={stagePicture("lantern", "tall")} />
        {/* Low, so the recording's first frame is never waiting behind a backdrop. */}
        <img
          src={stagePicture("lantern", "wide")}
          alt=""
          width={1920}
          height={1080}
          fetchPriority="low"
        />
      </picture>
      <div className="stage-sky__blocks" />
      <div className="stage-sky__cut" />
      <div className="stage-sky__shade" />
    </div>
  );
}
