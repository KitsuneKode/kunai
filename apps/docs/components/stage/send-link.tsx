"use client";

import { homeSend } from "@/lib/home-content";
import { useEffect, useRef, useState } from "react";

/** On a phone the command is no use, so the page itself is what to take home. */
export function SendLink({ className }: { readonly className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const send = async () => {
    const page = { title: "Kunai", url: `${location.origin}/` };
    if (navigator.share) {
      // Closing the share sheet rejects, and is an answer too.
      await navigator.share(page).catch(() => {});
      return;
    }
    await navigator.clipboard.writeText(page.url).then(
      () => {
        setCopied(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), 2200);
        return undefined;
      },
      () => {},
    );
  };

  return (
    <button type="button" className={`stage-button ${className ?? ""}`} onClick={() => void send()}>
      <span key={String(copied)}>{copied ? homeSend.sent : homeSend.label}</span>
    </button>
  );
}
