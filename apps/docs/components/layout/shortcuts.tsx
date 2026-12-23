"use client";

import { SHOW_KIND } from "@/components/home/events";
import { copyInstall, systemOf } from "@/lib/install-here";
import { bedtime } from "@/lib/kanna/bedtime";
import { TAKES_KEYS, shortcutFor } from "@/lib/shortcuts";
import { useCallback, useEffect, useRef, useState } from "react";

const OFF = "kunai:keys-off";

function keysAreOff(): boolean {
  try {
    return localStorage.getItem(OFF) !== null;
  } catch {
    return false;
  }
}

const SHEET = [
  ["/", "Search"],
  ["C", "Copy the install command"],
  ["1 to 4", "Films, series, anime, YouTube (home page)"],
  ["K", "Send Kanna to bed, or call her"],
  ["?", "Show this list"],
] as const;

/** The site's own keys, the sheet that lists them, and the switch that turns them off. */
export function Shortcuts() {
  const sheet = useRef<HTMLDialogElement>(null);
  const enabled = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [note, setNote] = useState("");

  const say = useCallback((words: string) => {
    setNote(words);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNote(""), 2400);
  }, []);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const asked = shortcutFor({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        defaultPrevented: event.defaultPrevented,
        repeat: event.repeat,
        typing: !!target?.closest(TAKES_KEYS),
      });
      if (!asked) return;
      // The question mark still opens the sheet, or nobody could turn the keys back on.
      if (asked.does !== "help" && keysAreOff()) return;

      if (asked.does === "kind") {
        if (!document.querySelector(".hero")) return;
        window.dispatchEvent(new CustomEvent(SHOW_KIND, { detail: asked.kind }));
      } else if (asked.does === "help") {
        if (enabled.current) enabled.current.checked = !keysAreOff();
        sheet.current?.showModal();
      } else if (asked.does === "kanna") {
        bedtime.set(!bedtime.inBed());
        say(bedtime.inBed() ? "Kanna went to bed" : "Kanna is on her way");
      } else if (asked.does === "copy") {
        void copyInstall(systemOf(navigator.userAgent), () => say("Install command copied"));
      } else {
        const prompt = document.querySelector<HTMLInputElement>(".term__prompt input");
        if (prompt) prompt.focus();
        // Both search dialogs already listen for this.
        else {
          dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
        }
      }
      event.preventDefault();
    };
    addEventListener("keydown", press);
    return () => {
      removeEventListener("keydown", press);
      window.clearTimeout(timer.current);
    };
  }, [say]);

  return (
    <>
      <output className="toast">{note}</output>
      <dialog ref={sheet} className="keys" aria-labelledby="keys-title" closedby="any">
        <h2 id="keys-title">Shortcuts</h2>
        <dl>
          {SHEET.map(([key, does]) => (
            <div key={key} style={{ display: "contents" }}>
              <dt>
                <kbd>{key}</kbd>
              </dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
        <label>
          <input
            type="checkbox"
            ref={enabled}
            defaultChecked
            onChange={(event) => {
              try {
                if (event.target.checked) localStorage.removeItem(OFF);
                else localStorage.setItem(OFF, "1");
              } catch {
                // Storage can be blocked, and then the keys stay as they were.
              }
            }}
          />
          Use single-key shortcuts
        </label>
        <form method="dialog">
          <button type="submit" className="button button--ink">
            Close
          </button>
        </form>
      </dialog>
    </>
  );
}
