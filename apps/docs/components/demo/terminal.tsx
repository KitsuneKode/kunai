"use client";

import { useInView } from "@/components/demo/use-in-view";
import { useLast } from "@/components/demo/use-last";
import {
  type Demo,
  type DemoEvent,
  type Lane,
  FOUND_AFTER,
  choices,
  clock,
  current,
  playingEpisode,
  race,
  winner,
} from "@/lib/demo/machine";
import { type Kind, type Title, KIND_NAME, KIND_TAB, episodes } from "@/lib/demo/titles";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
} from "react";

export type SourceNames = Readonly<Record<Kind, readonly string[]>>;
type Send = (event: DemoEvent) => void;
type Part = { readonly demo: Demo; readonly send: Send };

const art = (title: Title, crop: "wide" | "card") => `/demo/${title.id}-${crop}.avif`;

/** A custom property next to normal styles, which React's own type leaves out. */
const vars = (values: Readonly<Record<`--${string}`, string | number>>): CSSProperties => values;

const about = (title: Title) =>
  title.seasons
    ? `${KIND_NAME[title.kind]}, ${title.year}, ${title.seasons.length === 1 ? "1 season" : `${title.seasons.length} seasons`}`
    : `${KIND_NAME[title.kind]}, ${title.year}, ${Math.round(title.seconds / 60)} min`;

/** "S2 E4", the way the app writes an episode. */
function named(title: Title, at: number): string {
  const episode = episodes(title)[at];
  return episode ? `S${episode.season} E${episode.number}` : "";
}

function resumeLabel(title: Title): string {
  if (!title.stopped) return title.seasons ? "Play S1 E1" : "Play";
  return title.seasons
    ? `Resume ${named(title, title.stopped.episode ?? 0)}`
    : `Resume at ${clock(title.stopped.at * title.seconds)}`;
}

/** The picture behind the words. A new one cuts in over the one before it. */
function Backdrop({ title }: { readonly title: Title }) {
  const before = useLast(title);
  return (
    <div className="term__art" aria-hidden="true">
      {before === title ? null : <img key={`${before.id}-old`} src={art(before, "wide")} alt="" />}
      <img
        key={title.id}
        src={art(title, "wide")}
        alt=""
        width={1600}
        height={900}
        fetchPriority="high"
        data-cut={before === title ? undefined : ""}
      />
    </div>
  );
}

function Press({
  send,
  name,
  children,
  main = false,
}: {
  readonly send: Send;
  readonly name: string;
  readonly children: ReactNode;
  readonly main?: boolean;
}) {
  return (
    <button
      type="button"
      className={main ? "term__do term__do--main" : "term__do"}
      onClick={() => send({ type: "key", key: name })}
    >
      {children}
    </button>
  );
}

function Words({ title }: { readonly title: Title }) {
  return (
    <>
      <p className="term__name">{title.name}</p>
      <p className="term__dim">{about(title)}</p>
      <p className="term__line">{title.line}</p>
    </>
  );
}

function Home({ demo, send }: Part) {
  const title = current(demo);
  return (
    <div className="term__home">
      <div className="term__about">
        <Words title={title} />
        <div className="term__row">
          <Press send={send} name="Enter" main>
            <b>Enter</b> {resumeLabel(title)}
          </Press>
          <Press send={send} name=" ">
            <b>Space</b> Details
          </Press>
        </div>
      </div>
      <ul className="term__shelf">
        {choices(demo).map((entry, at) => (
          <li key={entry.id}>
            <button
              type="button"
              aria-pressed={at === demo.at}
              onClick={() => send(at === demo.at ? { type: "play" } : { type: "point", at })}
            >
              <span className="term__poster">
                <img src={art(entry, "card")} alt="" width={400} height={225} decoding="async" />
                {entry.stopped ? <i style={vars({ "--at": entry.stopped.at })} /> : null}
              </span>
              <span>{entry.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Results({ demo, send }: Part) {
  const found = choices(demo);
  if (found.length === 0) {
    return (
      <div className="term__none">
        <p>Nothing called “{demo.query}” in this demo.</p>
        <p className="term__dim">Try sintel, moth, bus or llama. The real one looks online.</p>
      </div>
    );
  }
  return (
    <ul className="term__results">
      {found.map((title, at) => (
        <li key={title.id}>
          <button
            type="button"
            data-kind={title.kind}
            aria-current={at === demo.at}
            onPointerEnter={() => send({ type: "point", at })}
            onClick={() =>
              send(title.seasons ? { type: "open", title: title.id } : { type: "play" })
            }
          >
            <span>{title.name}</span>
            <span className="term__dim">{about(title)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** How strong a cell's color is, from the steps the app uses. */
const heat = (rating: number) => 1 + [7, 8, 8.8].filter((step) => rating >= step).length;

/** Every episode as the app draws it: filled by its rating, or a bare number once it was watched. */
function EpisodeMap({ demo, send }: Part) {
  const title = current(demo);
  const watched = title.stopped?.episode ?? 0;
  const all = episodes(title);
  if (all.length === 0) return null;
  return (
    <fieldset className="term__map" aria-label="Episodes, colored by rating">
      {[...new Set(all.map((episode) => episode.season))].map((season) => (
        <div key={season}>
          <span className="term__dim">S{season}</span>
          {all.map((episode, at) =>
            episode.season === season ? (
              <button
                key={`${episode.season}-${episode.number}`}
                type="button"
                aria-label={`Season ${episode.season}, episode ${episode.number}, rated ${episode.rating}${at < watched ? ", watched" : ""}`}
                aria-pressed={at === demo.episode}
                data-heat={at < watched ? undefined : heat(episode.rating)}
                onClick={() =>
                  send(at === demo.episode ? { type: "play" } : { type: "episode", at })
                }
              >
                {episode.number}
              </button>
            ) : null,
          )}
        </div>
      ))}
    </fieldset>
  );
}

function TitlePage({ demo, send }: Part) {
  const title = current(demo);
  const resumes = title.stopped && (title.stopped.episode ?? 0) === demo.episode;
  return (
    <div className="term__title">
      <Words title={title} />
      <div className="term__row">
        <Press send={send} name="Enter" main>
          <b>Enter</b>{" "}
          {title.seasons
            ? `${resumes ? "Resume" : "Play"} ${named(title, demo.episode)}`
            : resumeLabel(title)}
        </Press>
        <Press send={send} name="Escape">
          <b>Esc</b> Back
        </Press>
      </div>
      <EpisodeMap demo={demo} send={send} />
    </div>
  );
}

export function Lanes({ lanes }: { readonly lanes: readonly Lane[] }) {
  return (
    <ul className="term__lanes">
      {lanes.map((lane) => (
        <li key={lane.name} data-state={lane.state}>
          <span>{lane.name}</span>
          <i style={vars({ "--share": lane.share })} />
          <span>{lane.words}</span>
        </li>
      ))}
    </ul>
  );
}

function Finding({ demo, names }: { readonly demo: Demo; readonly names: readonly string[] }) {
  const title = current(demo);
  return (
    <div className="term__finding">
      <p className="term__name">{title.name}</p>
      <p className="term__dim">
        {title.seasons ? `${named(title, demo.episode)}. ` : ""}
        {demo.waited < FOUND_AFTER ? "Finding a stream" : "Opening your player"}
      </p>
      <Lanes lanes={race(names, demo.waited, demo.passed)} />
    </div>
  );
}

function Remote({ demo, send, source }: Part & { readonly source: string }) {
  const title = current(demo);
  const episode = playingEpisode(demo);
  return (
    <div className="term__remote">
      <p className="term__dim">
        {demo.paused ? "Paused" : "Playing"} from {source}
      </p>
      <p className="term__name">{title.name}</p>
      <p className="term__dim">{episode ? named(title, demo.episode) : about(title)}</p>
      <div className="term__time">
        <span>{clock(demo.position)}</span>
        <input
          type="range"
          min={0}
          max={title.seconds - 1}
          value={Math.floor(demo.position)}
          aria-label="Position"
          aria-valuetext={clock(demo.position)}
          style={vars({ "--at": demo.position / title.seconds })}
          onChange={(event) => send({ type: "seek", position: Number(event.target.value) })}
        />
        <span>{clock(title.seconds)}</span>
      </div>
      <p className="term__volume">
        Volume <i style={vars({ "--share": demo.volume / 100 })} /> {demo.volume}
      </p>
    </div>
  );
}

/** The other window: mpv, opened by Kunai and driven from the terminal. */
function Player({ demo, send }: Part) {
  const title = current(demo);
  const video = useRef<HTMLVideoElement>(null);
  const jumped = useRef(demo.position);

  useEffect(() => {
    const film = video.current;
    if (!film) return;
    if (demo.paused) film.pause();
    // A browser may refuse to play, which leaves the still up. Nothing else depends on it.
    else void film.play().catch(() => {});
  }, [demo.paused]);

  // The clip is a few seconds of the film, so a jump lands somewhere else in those seconds.
  useEffect(() => {
    const film = video.current;
    const moved = Math.abs(demo.position - jumped.current) > 2;
    jumped.current = demo.position;
    if (film && moved && film.duration) film.currentTime = demo.position % film.duration;
  }, [demo.position]);

  return (
    <div className="player">
      <p>
        <span>{title.name} - mpv</span>
        <button
          type="button"
          aria-label="Close the player"
          onClick={() => send({ type: "key", key: "q" })}
        />
      </p>
      <button
        type="button"
        className="player__film"
        aria-label={demo.paused ? "Resume" : "Pause"}
        data-paused={demo.paused ? "" : undefined}
        onClick={() => send({ type: "key", key: " " })}
      >
        {title.clip ? (
          <video
            ref={video}
            key={title.clip}
            poster={art(title, "wide")}
            muted
            loop
            playsInline
            autoPlay
            preload="auto"
            aria-hidden="true"
          >
            <source src={`/demo/${title.clip}.webm`} type="video/webm" />
            <source src={`/demo/${title.clip}.mp4`} type="video/mp4" />
          </video>
        ) : (
          <img src={art(title, "wide")} alt="" />
        )}
        <span className="player__seek">
          <i style={vars({ "--at": demo.position / title.seconds })} />
        </span>
      </button>
    </div>
  );
}

type Hint = readonly [key: string, label: string, says: string];

function hints(demo: Demo): readonly Hint[] {
  switch (demo.view) {
    case "home":
      return [
        ["ArrowLeft", "←", "back"],
        ["ArrowRight", "→", "next"],
        ["Enter", "Enter", "play"],
        [" ", "Space", "details"],
      ];
    case "results":
      return [
        ["ArrowUp", "↑", "up"],
        ["ArrowDown", "↓", "down"],
        ["Enter", "Enter", "open"],
        ["Escape", "Esc", "home"],
      ];
    case "title":
      return current(demo).seasons
        ? [
            ["ArrowLeft", "←", ""],
            ["ArrowRight", "→", "episode"],
            ["ArrowUp", "↑", ""],
            ["ArrowDown", "↓", "season"],
            ["Escape", "Esc", "back"],
          ]
        : [["Escape", "Esc", "back"]];
    case "finding":
      return [["Escape", "Esc", "cancel"]];
    case "playing": {
      const kind = current(demo).kind;
      return [
        [" ", "Space", demo.paused ? "resume" : "pause"],
        ["ArrowLeft", "←", "10 s"],
        ["ArrowRight", "→", "10 s"],
        ["ArrowDown", "↓", "quieter"],
        ["ArrowUp", "↑", "louder"],
        ...(kind === "youtube" ? [] : [["F", "Shift+F", "other source"] as const]),
        ...(current(demo).seasons ? [["n", "n", "next"] as const] : []),
        ["q", "q", "stop"],
      ];
    }
  }
}

const TABS = ["films", "anime", "youtube"] as const satisfies readonly Kind[];

/** What a screen reader hears when the screen changes. */
function said(demo: Demo, source: string): string {
  const title = current(demo).name;
  if (demo.view === "finding") return `Finding a stream for ${title}`;
  if (demo.view === "playing")
    return `${demo.paused ? "Paused" : "Playing"} ${title} from ${source}`;
  if (demo.view === "results") return `${choices(demo).length} found`;
  return "";
}

/**
 * Kunai, close enough to learn it: the same screens, keys and names of sources.
 * It searches a short list and pretends to stream. Nothing here goes online.
 */
export function Terminal({ demo, send, sources }: Part & { readonly sources: SourceNames }) {
  const [frame, seen] = useInView<HTMLFieldSetElement>();
  const prompt = useRef<HTMLInputElement>(null);
  const engaged = useRef<"no" | "keys" | "pointer">("no");
  const title = current(demo);
  const names = sources[title.kind];
  const source = winner(names, demo.passed);
  const typing = demo.view === "home" || demo.view === "results";
  const moving = demo.view === "finding" || (demo.view === "playing" && !demo.paused);

  useEffect(() => {
    if (!moving || !seen) return undefined;
    let last = performance.now();
    const timer = window.setInterval(
      () => {
        const now = performance.now();
        // A hidden tab stops the clock instead of jumping ahead when it comes back.
        if (!document.hidden) send({ type: "tick", ms: Math.min(now - last, 1000) });
        last = now;
      },
      demo.view === "finding" ? 90 : 250,
    );
    return () => window.clearInterval(timer);
  }, [moving, seen, demo.view, send]);

  // A new screen takes the focused control away, so the keys have to land somewhere.
  useEffect(() => {
    if (engaged.current === "no") return;
    const inside = frame.current?.contains(document.activeElement);
    if (inside && document.activeElement !== frame.current) return;
    if (!inside && document.activeElement !== document.body) return;
    // On a phone this would open the keyboard over the screen that just appeared.
    const prompted = demo.view === "home" || demo.view === "results";
    if (prompted && engaged.current === "keys") prompt.current?.focus({ preventScroll: true });
    else frame.current?.focus({ preventScroll: true });
  }, [demo.view, frame]);

  const onKeyDown = (event: KeyboardEvent<HTMLFieldSetElement>) => {
    engaged.current = "keys";
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const { target, key } = event;
    if (target instanceof HTMLButtonElement && (key === "Enter" || key === " ")) return;
    if (target instanceof HTMLInputElement) {
      if (target.type === "range" && key.startsWith("Arrow")) return;
      if (target.type === "text") {
        // The prompt keeps every key that means something to somebody typing.
        if (key.length === 1 && !(key === " " && demo.query === "")) return;
        if (demo.query !== "" && (key === "ArrowLeft" || key === "ArrowRight")) return;
      }
    }
    if (key !== "Enter" && !hints(demo).some(([name]) => name === key)) return;
    event.preventDefault();
    send({ type: "key", key });
  };

  const onPointerUp = (event: PointerEvent<HTMLFieldSetElement>) => {
    engaged.current = "pointer";
    if (event.pointerType !== "mouse" || !(event.target instanceof Element)) return;
    if (event.target.closest("button,input,label") || getSelection()?.toString()) return;
    (typing ? prompt.current : frame.current)?.focus({ preventScroll: true });
  };

  return (
    <div className="term-stage night" data-kind={title.kind} id="try">
      {/* The keys work wherever the focus is inside, the way they do in a real terminal. Every one of
          them is also a button on the screen. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <fieldset
        ref={frame}
        className="term"
        aria-label="Kunai demo"
        data-view={demo.view}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        onPointerUp={onPointerUp}
        onBlur={(event) => {
          // Somebody who left for the page should not be pulled back by the next change here.
          const { target, currentTarget, relatedTarget } = event;
          if (target.isConnected && !currentTarget.contains(relatedTarget)) engaged.current = "no";
        }}
      >
        <Backdrop title={title} />
        <div className="term__top">
          <div className="term__tabs">
            {TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={KIND_TAB[tab] === KIND_TAB[title.kind]}
                onClick={() => send({ type: "kind", kind: tab })}
              >
                {KIND_TAB[tab]}
              </button>
            ))}
          </div>
          {typing ? (
            <label className="term__prompt">
              <span className="sr-only">Search the demo</span>
              <input
                ref={prompt}
                type="text"
                value={demo.query}
                placeholder="Type a title, like sintel"
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                maxLength={40}
                onChange={(event) => send({ type: "type", query: event.target.value })}
              />
            </label>
          ) : null}
        </div>
        <div className="term__body" key={demo.view}>
          {demo.view === "home" ? <Home demo={demo} send={send} /> : null}
          {demo.view === "results" ? <Results demo={demo} send={send} /> : null}
          {demo.view === "title" ? <TitlePage demo={demo} send={send} /> : null}
          {demo.view === "finding" ? <Finding demo={demo} names={names} /> : null}
          {demo.view === "playing" ? <Remote demo={demo} send={send} source={source} /> : null}
        </div>
        <div className="term__keys">
          {hints(demo).map(([key, label, says]) => (
            <button key={key} type="button" onClick={() => send({ type: "key", key })}>
              <kbd>{label}</kbd> {says}
            </button>
          ))}
        </div>
        <output className="sr-only">{said(demo, source)}</output>
      </fieldset>
      {demo.view === "playing" ? <Player demo={demo} send={send} key={title.id} /> : null}
    </div>
  );
}
