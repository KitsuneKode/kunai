import { stagePicture } from "@/components/stage/art";
import { InstallBox } from "@/components/stage/install-box";
import { PlayableTerminal, TerminalTiers } from "@/components/stage/live-terminal";
import { Race } from "@/components/stage/race";
import { Recording } from "@/components/stage/recording";
import { ShareMoment } from "@/components/stage/share-moment";
import { Sky } from "@/components/stage/sky";
import {
  homeEnd,
  homeHero,
  homeKinds,
  homeOffline,
  homeQuestions,
  homeRace,
  homeRecording,
  homeShare,
  homeTerminals,
  raceSources,
} from "@/lib/home-content";
import Link from "next/link";
import type { CSSProperties } from "react";

/**
 * Section order is the argument: try it, see the real thing, learn why it keeps
 * working, then what it plays and how it fits a day. Doubts are answered last,
 * right above the second chance to copy the command.
 */
export default function HomePageShell() {
  return (
    <main className="stage">
      <section className="stage-hero" data-sky="">
        <Sky />
        <div className="stage-in">
          <div className="stage-lead">
            <h1>{homeHero.title}</h1>
            <p>{homeHero.description}</p>
            <div data-sky-still="">
              <InstallBox id="install" />
            </div>
            <p className="stage-fine">{homeHero.fine}</p>
          </div>
          <PlayableTerminal />
        </div>
      </section>

      <section className="stage-proof" aria-labelledby="proof">
        <h2 id="proof">
          {homeRecording.title.split(" ").map((word, index) => (
            <span key={word} style={{ "--i": index } as CSSProperties}>
              {word}{" "}
            </span>
          ))}
        </h2>
        <Recording />
      </section>

      <section className="stage-in stage-section" aria-labelledby="race">
        <div className="stage-head">
          <h2 id="race">{homeRace.title}</h2>
          <p>{homeRace.line}</p>
        </div>
        <Race sources={raceSources()} />
      </section>

      <section className="stage-kinds" aria-label="What you can watch">
        {homeKinds.map((kind) => (
          <article key={kind.title}>
            <img src={stagePicture(kind.art, "tall")} alt="" loading="lazy" />
            <h3>{kind.title}</h3>
            <p>{kind.line}</p>
          </article>
        ))}
      </section>

      <section className="stage-in stage-section stage-split" aria-labelledby="share">
        <div className="stage-head">
          <h2 id="share">{homeShare.title}</h2>
          <p>{homeShare.line}</p>
        </div>
        <ShareMoment />
      </section>

      <section className="stage-train" aria-labelledby="offline">
        <picture>
          <source media="(max-width: 860px)" srcSet={stagePicture("snow", "tall")} />
          <img src={stagePicture("snow", "wide")} alt="" loading="lazy" />
        </picture>
        <div className="stage-in">
          <h2 id="offline">{homeOffline.title}</h2>
          <p>{homeOffline.line}</p>
          <code>kunai --offline</code>
        </div>
      </section>

      <section className="stage-in stage-section" aria-labelledby="terminals">
        <div className="stage-head">
          <h2 id="terminals">{homeTerminals.title}</h2>
          <p>{homeTerminals.line}</p>
        </div>
        <TerminalTiers />
      </section>

      <section className="stage-questions" aria-labelledby="questions">
        <div className="stage-in">
          <h2 id="questions">Before you paste that command</h2>
          <div>
            {homeQuestions.map((item, index) => (
              <details key={item.question} name="questions" open={index === 0}>
                <summary>{item.question}</summary>
                <p>
                  {item.answer} <Link href={item.link.href}>{item.link.label}</Link>
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="stage-in stage-end" aria-labelledby="end">
        <div>
          <h2 id="end">{homeEnd.title}</h2>
          <InstallBox />
        </div>
      </section>
    </main>
  );
}
