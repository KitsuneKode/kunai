import { stagePicture } from "@/components/stage/art";
import { InstallBox } from "@/components/stage/install-box";
import { PlayableTerminal } from "@/components/stage/live-terminal";
import { Opening } from "@/components/stage/opening";
import { Race } from "@/components/stage/race";
import { Recording } from "@/components/stage/recording";
import { Scene } from "@/components/stage/scene";
import { SendLink } from "@/components/stage/send-link";
import { ShareMoment } from "@/components/stage/share-moment";
import { Sky } from "@/components/stage/sky";
import { SponsorStrip } from "@/components/support/sponsor-strip";
import {
  homeEnd,
  homeHero,
  homeKinds,
  homeOffline,
  homeQuestions,
  homeRace,
  homeShare,
  homeTrust,
  homeTry,
  raceSources,
} from "@/lib/home-content";
import { sceneSlots } from "@/lib/scene-slots";
import Link from "next/link";

/**
 * Section order is the argument: see it work and take it, what it plays, why
 * to trust it, try it, how it fits a day. Doubts are answered last, right above
 * the second chance to copy the command.
 */
export default function HomePageShell() {
  return (
    <main className="stage" id="content">
      <section className="stage-hero">
        <Sky />
        <div className="stage-in stage-lead">
          <h1>{homeHero.title}</h1>
          <p>{homeHero.description}</p>
          <div className="stage-take">
            <InstallBox id="install" />
            <SendLink className="stage-send" />
            <Opening />
          </div>
          <Recording />
          <p className="stage-fine">
            <span>{homeHero.fine}</span> <span>{homeHero.credit}</span>
          </p>
        </div>
      </section>

      <section className="stage-kinds" aria-label="What you can watch">
        {homeKinds.map((kind) => (
          <article key={kind.title}>
            <img
              src={stagePicture(kind.art, "card")}
              alt=""
              width={600}
              height={900}
              loading="lazy"
              decoding="async"
            />
            <h2>{kind.title}</h2>
            <p>{kind.line}</p>
          </article>
        ))}
      </section>

      <Race sources={raceSources()}>
        <div className="stage-head">
          <h2 id="race">{homeRace.title}</h2>
          <p>{homeRace.line}</p>
        </div>
      </Race>

      <section className="stage-in stage-trust" aria-label="Why trust it">
        {homeTrust.map((reason) => (
          <div key={reason.title}>
            <h3>{reason.title}</h3>
            <p>{reason.line}</p>
            {reason.link.href.startsWith("/") && !reason.link.href.includes(".") ? (
              <Link href={reason.link.href}>{reason.link.label}</Link>
            ) : (
              <a href={reason.link.href}>{reason.link.label}</a>
            )}
          </div>
        ))}
      </section>

      <section className="stage-in stage-section" aria-labelledby="try">
        <div className="stage-head">
          <h2 id="try">{homeTry.title}</h2>
          <p>{homeTry.line}</p>
        </div>
        <PlayableTerminal />
        <p className="stage-credit">{homeTry.note}</p>
      </section>

      <section className="stage-in stage-section stage-split" aria-labelledby="share">
        <div className="stage-head">
          <h2 id="share">{homeShare.title}</h2>
          <p>{homeShare.line}</p>
        </div>
        <ShareMoment />
      </section>

      <section className="stage-train" aria-labelledby="offline">
        <Scene art={{ wide: stagePicture("snow", "wide"), tall: stagePicture("snow", "tall") }} />
        <div className="stage-in">
          <h2 id="offline">{homeOffline.title}</h2>
          <p>{homeOffline.line}</p>
          <code>kunai --offline</code>
        </div>
      </section>

      <SponsorStrip />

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

      <section className="stage-end" aria-labelledby="end">
        <Scene slot={sceneSlots.homeEnd} art={{ wide: stagePicture("orbit", "wide") }} />
        <div className="stage-in">
          <h2 id="end">{homeEnd.title}</h2>
          <InstallBox />
        </div>
      </section>
    </main>
  );
}
