"use client";

import { useInView } from "@/components/stage/use-in-view";
import { useEffect, useState, type ComponentType } from "react";

/** Her walk along the footer, fetched only as the footer comes into view. */
export function FooterKanna() {
  const [slot, near] = useInView<HTMLDivElement>({ once: true, margin: "200px" });
  const [Patrol, setPatrol] = useState<ComponentType | null>(null);

  useEffect(() => {
    if (!near) return;
    void import("@/components/brand/kunai-fox-patrol").then((module) =>
      setPatrol(() => module.KunaiFoxPatrol),
    );
  }, [near]);

  return (
    <div ref={slot} className="site-footer__kanna">
      {Patrol ? <Patrol /> : null}
    </div>
  );
}
