"use client";

import { useEffect, useRef } from "react";

import { stagePicture } from "./art";

const CELL = 14;

/**
 * The lantern sea behind the headline.
 *
 * It arrives the way a picture does in a plain terminal, as coarse blocks, and
 * one diagonal cut brings it to full resolution. That entrance is CSS, so it
 * runs before any script. The script only lets the pointer turn a patch of the
 * sea back into blocks.
 */
export function Sky() {
  const blocks = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = blocks.current;
    const hero = layer?.closest<HTMLElement>("[data-sky]");
    if (!layer || !hero) return;
    if (!matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) return;

    let frame = 0;
    const hide = () => {
      cancelAnimationFrame(frame);
      layer.removeAttribute("data-lens");
    };
    const move = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || event.target.closest("[data-sky-still]")) {
        hide();
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = layer.getBoundingClientRect();
        const snap = (value: number) => Math.round(value / CELL) * CELL;
        layer.style.maskPosition = `${snap(event.clientX - box.left) - 112}px ${snap(event.clientY - box.top) - 112}px`;
        layer.setAttribute("data-lens", "");
      });
    };
    hero.addEventListener("pointermove", move);
    hero.addEventListener("pointerleave", hide);
    return () => {
      cancelAnimationFrame(frame);
      hero.removeEventListener("pointermove", move);
      hero.removeEventListener("pointerleave", hide);
    };
  }, []);

  return (
    <div className="stage-sky" aria-hidden="true">
      <picture>
        <source media="(max-width: 860px)" srcSet={stagePicture("lantern", "tall")} />
        {/* Decorative and already sized for its slot, so next/image adds a round trip and nothing else. */}
        <img src={stagePicture("lantern", "wide")} alt="" fetchPriority="high" />
      </picture>
      <div className="stage-sky__blocks" ref={blocks} />
      <div className="stage-sky__cut" />
      <div className="stage-sky__shade" />
    </div>
  );
}
