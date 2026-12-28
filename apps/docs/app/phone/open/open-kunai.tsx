"use client";

import { useEffect } from "react";

const KUNAI = "scriptable:///run/Kunai";

/** From its icon this page has one job: to be Kunai's way in. */
export function OpenKunai() {
  useEffect(() => {
    if (!window.matchMedia("(display-mode: standalone)").matches) return;
    const open = () => {
      if (document.visibilityState === "visible") location.href = KUNAI;
    };
    open();
    // The icon brings back this page as it was left, so it opens Kunai again then.
    document.addEventListener("visibilitychange", open);
    return () => document.removeEventListener("visibilitychange", open);
  }, []);
  return (
    <a href={KUNAI} className="button button--ink">
      Open Kunai
    </a>
  );
}
