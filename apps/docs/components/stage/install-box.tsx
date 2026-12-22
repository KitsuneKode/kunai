"use client";

import { copyAndAnnounce } from "@/lib/clipboard-copy";
import { homeHero } from "@/lib/home-content";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

type System = keyof typeof homeHero.installCommands;

const SYSTEMS = [
  { id: "unix", label: "Linux and macOS" },
  { id: "windows", label: "Windows" },
] as const satisfies readonly { readonly id: System; readonly label: string }[];

const never = () => () => {};
const isWindows = () => /Windows/i.test(navigator.userAgent);
const isPhone = () => /Android|iPhone|iPad/i.test(navigator.userAgent);
const no = () => false;

/**
 * The install command, and the one thing this site wants a visitor to do.
 *
 * Both commands are in the served HTML so a reader without JavaScript, and a
 * crawler, can still get either one.
 */
export function InstallBox({ id }: { readonly id?: string }) {
  const windows = useSyncExternalStore(never, isWindows, no);
  const phone = useSyncExternalStore(never, isPhone, no);
  const [chosen, setChosen] = useState<System | null>(null);
  const [status, setStatus] = useState<"idle" | "copied" | "selected">("idle");
  const timer = useRef<number | undefined>(undefined);
  const command = useRef<HTMLElement>(null);
  const system: System = chosen ?? (windows ? "windows" : "unix");

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    const show = (next: "copied" | "selected") => {
      setStatus(next);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setStatus("idle"), 2200);
    };
    const copied = await copyAndAnnounce(homeHero.installCommands[system], "install", {
      writeText: (value) => navigator.clipboard.writeText(value),
      onCopied: () => show("copied"),
      announce: (name) =>
        window.dispatchEvent(new CustomEvent("kunai:copied", { detail: { label: name } })),
    });
    if (copied || !command.current) return;
    window.getSelection()?.selectAllChildren(command.current);
    show("selected");
  };

  const idle = phone ? "Copy for your computer" : "Copy command";
  const label = { idle, copied: "Copied", selected: "Selected. Press Ctrl+C" }[status];

  return (
    <div className="stage-install" id={id}>
      <fieldset className="stage-install__systems" aria-label="System">
        {SYSTEMS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={system === entry.id}
            onClick={() => setChosen(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </fieldset>
      <div className="stage-install__row">
        {SYSTEMS.map((entry) => (
          <code
            key={entry.id}
            ref={system === entry.id ? command : undefined}
            hidden={system !== entry.id}
          >
            {homeHero.installCommands[entry.id]}
          </code>
        ))}
        <button type="button" className="stage-button" onClick={() => void copy()}>
          <span key={label}>{label}</span>
        </button>
      </div>
      <output className="sr-only">{status === "copied" ? "Install command copied" : ""}</output>
    </div>
  );
}
