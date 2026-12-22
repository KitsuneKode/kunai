"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ComponentType } from "react";

/**
 * The one place Kanna joins the page.
 *
 * She is a guest: nothing of hers loads until the page has finished and gone
 * quiet, and never for someone who asked for less motion. To change who turns
 * up, change the import below. To change where, change `isHerPlace`.
 */
const load = () =>
  import("@/components/brand/kunai-fox-roamer").then((module) => module.KunaiFoxRoamer);

/** Beside something to read. On the other pages she would stand on the button. */
const isHerPlace = (path: string) => path === "/docs" || path.startsWith("/docs/");

export function KannaMount() {
  const path = usePathname() ?? "/";
  const [Kanna, setKanna] = useState<ComponentType | null>(null);
  const welcome = isHerPlace(path);

  useEffect(() => {
    if (!welcome || Kanna || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    let gone = false;
    const come = () => {
      timer = window.setTimeout(() => {
        void load().then((loaded) => (gone ? undefined : setKanna(() => loaded)));
      }, 1200);
    };
    if (document.readyState === "complete") come();
    else addEventListener("load", come, { once: true });
    return () => {
      gone = true;
      clearTimeout(timer);
      removeEventListener("load", come);
    };
  }, [welcome, Kanna]);

  return welcome && Kanna ? <Kanna /> : null;
}
