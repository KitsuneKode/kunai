"use client";

import { copyAndAnnounce } from "@/lib/clipboard-copy";
import { SINTEL_FRAMES, SINTEL_SECONDS, sintelLink } from "@/lib/share-example";
import { useEffect, useRef, useState } from "react";

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/**
 * Drag through a real film and copy a real link to that second.
 *
 * The link is made by the same encoder the app uses, and opens the same page a
 * friend would see.
 */
export function ShareMoment() {
  const [seconds, setSeconds] = useState(330);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const link = sintelLink(seconds);
  const copied = copiedLink === link;
  const frame = SINTEL_FRAMES.findLastIndex((at) => at <= seconds);
  const at = Math.max(0, frame);

  const copy = () =>
    copyAndAnnounce(link, "share", {
      writeText: (value) => navigator.clipboard.writeText(value),
      onCopied: () => {
        setCopiedLink(link);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopiedLink(null), 2200);
      },
      announce: () => {},
    });

  return (
    <div className="stage-share">
      <div className="stage-share__film">
        <img
          src="/stage/sintel.webp"
          alt="A still from Sintel, near the chosen moment"
          width={2560}
          height={1088}
          loading="lazy"
          style={{ transform: `translate(${(at % 4) * -25}%, ${Math.floor(at / 4) * -25}%)` }}
        />
      </div>
      <div className="stage-share__bar">
        <output htmlFor="share-moment">{clock(seconds)}</output>
        <input
          id="share-moment"
          type="range"
          min={0}
          max={SINTEL_SECONDS}
          value={seconds}
          aria-label="Moment in the film"
          aria-valuetext={clock(seconds)}
          onChange={(event) => setSeconds(Number(event.target.value))}
          style={{ "--at": seconds / SINTEL_SECONDS } as React.CSSProperties}
        />
      </div>
      <div className="stage-share__link">
        <a href={link} target="_blank" rel="noreferrer">
          {link.replace("https://", "")}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <button type="button" className="stage-button" onClick={() => void copy()}>
          <span key={String(copied)}>{copied ? "Copied" : "Copy link"}</span>
        </button>
      </div>
      <p className="stage-credit">Sintel, Blender Foundation, CC BY.</p>
    </div>
  );
}
