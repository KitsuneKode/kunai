"use client";

import { homeOpening } from "@/lib/home-content";
import { createFilm, paintingFile, warmUp, type Film, type PaintingName } from "@/lib/opening/film";
import { createSound, type Sound } from "@/lib/opening/sound";
import { IconVolume, IconVolumeOff, IconX } from "@tabler/icons-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { InstallBox } from "./install-box";
import { SendLink } from "./send-link";

import "./opening-show.css";

export { warmUp };

export type OpeningShowProps = {
  /** Made by the press that opened this. Null when the browser has no sound. */
  readonly context: AudioContext | null;
  readonly onClose: () => void;
};

type Answer = (typeof homeOpening.answers)[number];
type Step = "film" | "name" | "question" | "begin";

const asksForStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
/** A phone or a tablet: nothing on it can run the command. */
const isHandheld = () => matchMedia("(hover: none) and (pointer: coarse)").matches;
const isAndroid = () => /Android/i.test(navigator.userAgent);

export function OpeningShow({ context, onClose }: OpeningShowProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const film = useRef<Film | null>(null);
  const sound = useRef<Sound | null>(null);
  const after = useRef<() => void>(() => {});
  const [step, setStep] = useState<Step>("film");
  /** Set when the film cannot be drawn: the same paintings, as plain pictures. */
  const [plain, setPlain] = useState<PaintingName | null>(null);
  const [answer, setAnswer] = useState<Answer>(homeOpening.answers[0]);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const [box, surface] = [dialog.current, canvas.current];
    if (!box || !surface) return undefined;
    let gone = false;
    box.showModal();
    const still = asksForStill();
    const heard = context ? createSound(context) : null;
    sound.current = heard;
    let clock = () => 0;
    const giveUp = () => {
      heard?.endOpening();
      setPlain((now) => now ?? "kanna");
      setStep((now) => (now === "film" ? "name" : now));
    };
    const made = createFilm({
      canvas: surface,
      still,
      seconds: () => clock(),
      onWords: () => setStep((now) => (now === "film" ? "name" : now)),
      onLost: giveUp,
    });
    film.current = made;
    void Promise.all([made.start(), still ? null : heard?.opening()]).then(([drawn, score]) => {
      if (gone) return undefined;
      if (!drawn) giveUp();
      const from = performance.now();
      clock = score ?? (() => (performance.now() - from) / 1000);
      return undefined;
    });
    return () => {
      gone = true;
      made.stop();
      heard?.close();
    };
  }, [context]);

  // The words that were just answered are gone, so the keyboard goes to the new ones.
  useEffect(() => {
    if (step === "film") return;
    dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true });
  }, [step]);

  const skip = () => {
    film.current?.skip();
    sound.current?.endOpening();
  };
  const toggle = () => {
    sound.current?.mute(!muted);
    setMuted(!muted);
  };
  const turnTo = (next: Answer): boolean => {
    setAnswer(next);
    setPlain((now) => (now ? next.art : null));
    return film.current?.turnTo(next.art) ?? false;
  };
  const look = (next: Answer, at: number) => {
    if (turnTo(next)) sound.current?.play("move", at);
  };
  const tryHere = () => {
    // Closing hands the keyboard back to the button, so this has to come after.
    after.current = () => dispatchEvent(new CustomEvent("kunai:try", { detail: answer.art }));
    dialog.current?.close();
  };

  const handheld = step === "begin" && isHandheld();

  return (
    <dialog
      ref={dialog}
      className="stage stage-opening"
      aria-label="The opening"
      onClose={() => {
        onClose();
        after.current();
      }}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "m") toggle();
        else if (step === "film" && !["Escape", "Tab", "Shift"].includes(event.key)) {
          event.preventDefault();
          skip();
        }
      }}
    >
      {plain ? <img key={plain} src={paintingFile(plain)} alt="" /> : null}
      <canvas
        ref={canvas}
        hidden={plain !== null}
        aria-hidden="true"
        onPointerMove={(event) => {
          const on = film.current?.isOnHer(event.nativeEvent.offsetX, event.nativeEvent.offsetY);
          event.currentTarget.style.cursor = on ? "grab" : "";
        }}
        onClick={(event) => {
          if (step === "film") {
            skip();
            return;
          }
          if (!film.current?.isOnHer(event.nativeEvent.offsetX, event.nativeEvent.offsetY)) return;
          film.current.pet();
          sound.current?.play("purr");
        }}
      />
      <div className="stage-opening__controls">
        {context ? (
          <button type="button" onClick={toggle} aria-label={muted ? "Sound on" : "Mute"}>
            {muted ? <IconVolumeOff /> : <IconVolume />}
          </button>
        ) : null}
        <button type="button" onClick={() => dialog.current?.close()} aria-label="Close">
          <IconX />
        </button>
      </div>

      {step === "film" ? null : (
        <div className="stage-opening__words" key={step}>
          {step === "name" ? (
            <>
              <h2 className="stage-opening__name">{homeOpening.name}</h2>
              <p>{homeOpening.line}</p>
              <button
                type="button"
                className="stage-button"
                data-first
                onClick={() => {
                  sound.current?.endOpening();
                  sound.current?.play("choose");
                  turnTo(answer);
                  setStep("question");
                }}
              >
                {homeOpening.start}
              </button>
            </>
          ) : null}

          {step === "question" ? (
            <>
              <h2>{homeOpening.question}</h2>
              <ul>
                {homeOpening.answers.map((item, at) => (
                  <li key={item.art}>
                    <button
                      type="button"
                      data-first={at === 0 ? "" : undefined}
                      data-shown={item.art === answer.art ? "" : undefined}
                      // Moving, not entering: the list can appear under a mouse at rest.
                      onPointerMove={(event) => {
                        if (event.pointerType === "mouse") look(item, at);
                      }}
                      onFocus={(event) => {
                        // A press focuses too, and already has a sound of its own.
                        if (event.currentTarget.matches(":focus-visible")) look(item, at);
                      }}
                      onKeyDown={(event) => {
                        const way = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                        if (!way) return;
                        event.preventDefault();
                        const all = [
                          ...(event.currentTarget
                            .closest("ul")
                            ?.querySelectorAll<HTMLElement>("button") ?? []),
                        ];
                        all.at((at + way) % all.length)?.focus();
                      }}
                      onClick={() => {
                        turnTo(item);
                        sound.current?.play("choose", at);
                        setStep("begin");
                      }}
                    >
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {step === "begin" && handheld ? (
            <>
              <h2>{homeOpening.phone.title}</h2>
              <p>{homeOpening.phone.line}</p>
              <SendLink />
              <button type="button" className="stage-quiet" data-first onClick={tryHere}>
                {homeOpening.tryHere}
              </button>
              {isAndroid() ? (
                <Link className="stage-quiet" href="/docs/users/platforms">
                  {homeOpening.phone.android}
                </Link>
              ) : null}
            </>
          ) : null}

          {step === "begin" && !handheld ? (
            <>
              <h2>{homeOpening.computer.title}</h2>
              <InstallBox />
              <p>
                {homeOpening.computer.next} <code>{answer.command}</code>
              </p>
              <button type="button" className="stage-quiet" data-first onClick={tryHere}>
                {homeOpening.tryHere}
              </button>
            </>
          ) : null}
        </div>
      )}
    </dialog>
  );
}
