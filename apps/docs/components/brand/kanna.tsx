"use client";

import { bedtime } from "@/lib/kanna/bedtime";
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

const REDUCED = "(prefers-reduced-motion: reduce)";

function onReducedChange(listener: () => void) {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
const prefersStill = () => window.matchMedia(REDUCED).matches;

type Whereabouts = "unknown" | "out" | "bed" | "still";

/** The server does not know, so the first paint never holds her. */
function useWhereabouts(): Whereabouts {
  const inBed = useSyncExternalStore<boolean | null>(bedtime.subscribe, bedtime.inBed, () => null);
  const still = useSyncExternalStore(onReducedChange, prefersStill, () => false);
  if (inBed === null) return "unknown";
  if (inBed) return "bed";
  return still ? "still" : "out";
}

/** Run once the page has loaded and has nothing better to do. */
function whenIdle(run: () => void): () => void {
  let idle = 0;
  const ask = () => {
    idle = window.requestIdleCallback
      ? window.requestIdleCallback(run, { timeout: 4000 })
      : window.setTimeout(run, 1200);
  };
  if (document.readyState === "complete") ask();
  else window.addEventListener("load", ask, { once: true });
  return () => {
    window.removeEventListener("load", ask);
    if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
    else window.clearTimeout(idle);
  };
}

/** Lets Kanna out on every page. Her code is only fetched when she is up. */
export function Kanna() {
  const whereabouts = useWhereabouts();
  const pathname = usePathname();

  useEffect(() => {
    if (whereabouts !== "out") return undefined;
    let bringIn: (() => void) | undefined;
    let left = false;
    const cancel = whenIdle(() => {
      void import("@/lib/kanna/roam").then(({ letKannaOut }) => {
        if (!left) bringIn = letKannaOut(document.body);
        return undefined;
      });
    });
    return () => {
      left = true;
      cancel();
      bringIn?.();
    };
  }, [whereabouts]);

  // A new page has new edges, even when it happens to be exactly as tall.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- deliberate re-run trigger
  useEffect(() => {
    window.dispatchEvent(new Event("kunai:page"));
  }, [pathname]);

  return null;
}

/** Her place on the footer, when she is asleep for good or not moving at all. */
export function KannaAtHome() {
  const whereabouts = useWhereabouts();
  if (whereabouts !== "bed" && whereabouts !== "still") return null;
  return (
    <div className="kunai-footer-kanna" aria-hidden="true">
      <span data-pose={whereabouts === "bed" ? "sleep" : "sit"} />
    </div>
  );
}

export function KannaBedButton({ className }: { readonly className?: string }) {
  const whereabouts = useWhereabouts();
  const inBed = whereabouts === "bed";
  return (
    <button
      type="button"
      className={className ?? "kunai-kanna-button"}
      onClick={() => bedtime.set(!inBed)}
      suppressHydrationWarning
    >
      {inBed ? "Call Kanna" : "Send Kanna to bed"}
    </button>
  );
}
