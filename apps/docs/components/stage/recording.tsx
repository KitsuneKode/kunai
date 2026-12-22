"use client";

import { homeRecording } from "@/lib/home-content";
import { IconPlayerPauseFilled, IconPlayerPlayFilled } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";

import { useInView } from "./use-in-view";

/**
 * The real app, recorded.
 *
 * It plays while it is on screen and stops when it is not. Someone who asked
 * for less motion gets the first frame and a play button instead.
 */
export function Recording() {
  const [frame, inView] = useInView<HTMLDivElement>({ threshold: 0.35 });
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (inView && !stopped && !calm) void element.play().catch(() => {});
    else if (!inView) element.pause();
  }, [inView, stopped]);

  const toggle = () => {
    const element = video.current;
    if (!element) return;
    setStopped(!element.paused);
    if (element.paused) void element.play().catch(() => {});
    else element.pause();
  };

  return (
    <figure className="stage-recording">
      <div className="stage-recording__frame" ref={frame}>
        <video
          ref={video}
          muted
          loop
          playsInline
          preload="none"
          width={1920}
          height={1080}
          poster="/stage/recording.webp"
          aria-label="A search for the film Sintel in Kunai, which then plays in mpv. No sound."
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        >
          <source src="/stage/recording.mp4" type="video/mp4" />
        </video>
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? "Pause recording" : "Play recording"}
        >
          {playing ? <IconPlayerPauseFilled /> : <IconPlayerPlayFilled />}
        </button>
      </div>
      <figcaption>{homeRecording.credit}</figcaption>
    </figure>
  );
}
