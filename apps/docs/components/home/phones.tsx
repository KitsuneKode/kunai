"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The phone page in two phones, filmed from the page itself with the demo's own titles.
 * They play while they are on screen, unless the visitor asked for less motion.
 */
const PHONES = [
  {
    name: "iphone",
    height: 1215,
    alt: "Kunai on an iPhone. Someone scrolls past what they were watching and what is popular, taps Sintel, and the film plays.",
  },
  {
    name: "android",
    height: 1265,
    alt: "Kunai on an Android phone. Someone searches for a series, opens it and looks through its seasons and episodes.",
  },
] as const;

export function Phones() {
  const box = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const stage = box.current;
    if (!stage || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let seen = false;
    const watch = new IntersectionObserver(
      ([entry]) => {
        // Only the first sight starts them: a visitor who paused them stays in charge.
        if (!entry?.isIntersecting || seen) return;
        seen = true;
        setPlaying(true);
      },
      { threshold: 0.35 },
    );
    watch.observe(stage);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    for (const film of box.current?.querySelectorAll("video") ?? []) {
      // A browser may refuse to play, which leaves the still up.
      if (playing) void film.play().catch(() => {});
      else film.pause();
    }
  }, [playing]);

  return (
    <div className="phones">
      <div className="phones__stage" ref={box}>
        {PHONES.map(({ name, height, alt }) => (
          <div key={name} className="phone" data-phone={name}>
            <video
              poster={`/demo/phone-${name}.avif`}
              aria-label={alt}
              width={600}
              height={height}
              muted
              loop
              playsInline
              preload="none"
            >
              <source src={`/demo/phone-${name}.webm`} type="video/webm" />
              <source src={`/demo/phone-${name}.mp4`} type="video/mp4" />
            </video>
          </div>
        ))}
      </div>
      <p className="note">
        <button type="button" className="link" onClick={() => setPlaying(!playing)}>
          {playing ? "Pause" : "Play"}
        </button>
        This is Kunai itself with sample titles. Sintel, Tears of Steel and Cosmos Laundromat are
        Blender’s open films, CC BY.
      </p>
    </div>
  );
}
