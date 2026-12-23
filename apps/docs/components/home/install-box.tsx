"use client";

import { INSTALL, type System, copyInstall, systemOf } from "@/lib/install-here";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";

const SYSTEMS = [
  { id: "unix", label: "Linux and macOS" },
  { id: "windows", label: "Windows" },
] as const satisfies readonly { readonly id: System; readonly label: string }[];

const never = () => () => {};
const here = () => systemOf(navigator.userAgent);
const unknown = (): System => "unix";

/**
 * The install command, and the one thing this site wants a visitor to do.
 *
 * Both commands are in the served HTML, and the stylesheet shows both when
 * scripts are off, so every reader can get either one.
 */
export function InstallBox({
  id,
  children,
}: {
  readonly id?: string;
  /** What to know before running it. The next step takes its place once the command is copied. */
  readonly children?: ReactNode;
}) {
  const detected = useSyncExternalStore(never, here, unknown);
  const [chosen, setChosen] = useState<System | null>(null);
  /** Which command was taken, so switching systems never says "Copied" for the other one. */
  const [taken, setTaken] = useState<{ system: System; how: "copied" | "selected" } | null>(null);
  const [next, setNext] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const command = useRef<HTMLElement>(null);
  const system = chosen ?? detected;
  const status = taken?.system === system ? taken.how : "idle";

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    const show = (how: "copied" | "selected") => {
      setTaken({ system, how });
      setNext(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setTaken(null), 2400);
    };
    if ((await copyInstall(system, () => show("copied"))) || !command.current) return;
    window.getSelection()?.selectAllChildren(command.current);
    show("selected");
  };

  const label = { idle: "Copy", copied: "Copied", selected: "Copy the selected text" }[status];

  return (
    <div className="install" id={id}>
      <fieldset className="install__systems" aria-label="System">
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
      <div className="install__row night">
        {SYSTEMS.map((entry) => (
          <code
            key={entry.id}
            ref={system === entry.id ? command : undefined}
            data-other={system === entry.id ? undefined : ""}
          >
            {INSTALL[entry.id]}
          </code>
        ))}
        <button
          type="button"
          className="button button--main"
          aria-label={status === "idle" ? "Copy install command" : label}
          onClick={() => void copy()}
        >
          <span key={label}>{label}</span>
        </button>
      </div>
      <p className="install__next" aria-live="polite">
        {next ? (
          <>
            Paste it in your terminal and press Enter. Then open a new terminal and run{" "}
            <code>kunai</code>.
          </>
        ) : (
          children
        )}
      </p>
    </div>
  );
}
