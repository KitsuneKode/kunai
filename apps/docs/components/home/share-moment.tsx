"use client";

import { copyAndAnnounce } from "@/lib/clipboard-copy";
import { clock } from "@/lib/demo/machine";
import { SINTEL_FRAMES, SINTEL_SECONDS, sintelLink } from "@/lib/share-example";
import { useEffect, useRef, useState } from "react";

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
  const at = Math.max(
    0,
    SINTEL_FRAMES.findLastIndex((frame) => frame <= seconds),
  );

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
    <div className="moment night">
      <div className="moment__film">
        <img
          src="/demo/sintel-frames.webp"
          alt="A still from Sintel, near the chosen moment"
          width={2560}
          height={1088}
          loading="lazy"
          style={{ transform: `translate(${(at % 4) * -25}%, ${Math.floor(at / 4) * -25}%)` }}
        />
      </div>
      <div className="moment__bar">
        <output htmlFor="share-moment">{clock(seconds)}</output>
        <input
          id="share-moment"
          type="range"
          min={0}
          max={SINTEL_SECONDS}
          value={seconds}
          aria-label="Choose a moment in Sintel"
          aria-valuetext={clock(seconds)}
          onChange={(event) => setSeconds(Number(event.target.value))}
          // SAFETY: a custom property is valid CSS; React's style type does not list them.
          style={{ "--at": seconds / SINTEL_SECONDS } as React.CSSProperties}
        />
      </div>
      <div className="moment__link">
        <a href={link} target="_blank" rel="noreferrer">
          {link.replace("https://", "")}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <button type="button" className="button button--main" onClick={() => void copy()}>
          <span key={String(copied)}>{copied ? "Link copied" : "Copy link"}</span>
        </button>
      </div>
    </div>
  );
}
