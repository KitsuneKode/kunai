"use client";

import type { Kind } from "@/lib/demo/titles";
import type { ReactNode } from "react";

import { SHOW_KIND } from "./events";

/** Takes the visitor back up to the demo, showing this kind. */
export function KindButton({
  kind,
  children,
}: {
  readonly kind: Kind;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="kinds__open"
      onClick={() => {
        window.dispatchEvent(new CustomEvent(SHOW_KIND, { detail: kind }));
        document.getElementById("try")?.scrollIntoView({ block: "center" });
      }}
    >
      {children}
    </button>
  );
}
