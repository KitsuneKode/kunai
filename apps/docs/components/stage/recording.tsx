"use client";

import { IconPlayerPauseFilled, IconPlayerPlayFilled } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

import { useInView } from "./use-in-view";

type Connection = { readonly saveData?: boolean };

/** Someone who asked for less motion, or to save data, starts it themselves. */
function wantsQuiet(): boolean {
  // SAFETY: `connection` is not in every browser, so it is read as possibly missing.
  const connection = (navigator as Navigator & { readonly connection?: Connection }).connection;
  return matchMedia("(prefers-reduced-motion: reduce)").matches || (connection?.saveData ?? false);
}

/**
 * The real app, recorded: the first thing anyone sees.
 *
 * The poster is a plain picture, so it paints with the page and needs no script.
 * The video is fetched after the page has loaded, plays while it is on screen,
 * and stops when it is not. Replace the clip with `bun run recording`.
 */
export function Recording() {
  const [frame, inView] = useInView<HTMLDivElement>({ threshold: 0.25 });
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [begun, setBegun] = useState(false);
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (!inView) {
      element.pause();
      return;
    }
    if (stopped || wantsQuiet()) return;
    let timer = 0;
    const play = () => {
      timer = window.setTimeout(() => void element.play().catch(() => {}), 300);
    };
    if (document.readyState === "complete") play();
    else addEventListener("load", play, { once: true });
    return () => {
      clearTimeout(timer);
      removeEventListener("load", play);
    };
  }, [inView, stopped]);

  const toggle = () => {
    const element = video.current;
    if (!element) return;
    setStopped(!element.paused);
    if (element.paused) void element.play().catch(() => {});
    else element.pause();
  };

  return (
    <div className="stage-recording" ref={frame} data-begun={begun ? "" : undefined}>
      <video
        ref={video}
        muted
        loop
        playsInline
        preload="none"
        aria-label="A search for a film in Kunai, which then plays in mpv. No sound."
        onPlaying={() => {
          setBegun(true);
          setPlaying(true);
        }}
        onPause={() => setPlaying(false)}
      >
        <source
          src="/stage/recording-tall.webm"
          type='video/webm; codecs="av01.0.08M.08"'
          media="(max-width: 860px)"
        />
        <source src="/stage/recording-tall.mp4" type="video/mp4" media="(max-width: 860px)" />
        <source src="/stage/recording.webm" type='video/webm; codecs="av01.0.08M.08"' />
        <source src="/stage/recording.mp4" type="video/mp4" />
      </video>
      <picture>
        <source
          media="(max-width: 860px)"
          srcSet="/stage/recording-tall.webp"
          width={720}
          height={900}
        />
        <img
          src="/stage/recording.webp"
          alt="Kunai in a terminal: a film to resume, its artwork, and a row of posters."
          width={1600}
          height={900}
          fetchPriority="high"
        />
      </picture>
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause recording" : "Play recording"}
      >
        {playing ? <IconPlayerPauseFilled /> : <IconPlayerPlayFilled />}
      </button>
    </div>
  );
}
