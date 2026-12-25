import { Hero } from "@/components/home/hero";
import { InstallBox } from "@/components/home/install-box";
import { KindButton } from "@/components/home/kind-button";
import { Phones } from "@/components/home/phones";
import { SendLink } from "@/components/home/send-link";
import { ShareMoment } from "@/components/home/share-moment";
import { SourceLine } from "@/components/home/source-line";
import { Scene } from "@/components/layout/scene";
import { SponsorStrip } from "@/components/support/sponsor-strip";
import { demoSources } from "@/lib/demo/sources";
import { homeKeys, homeKinds, homeQuestions, homeTrust } from "@/lib/home-content";
import Link from "next/link";

/**
 * Section order is the argument: use it and take it, what it plays, what it
 * does when a site fails, three things worth having, why it is safe. Doubts are
 * answered last, right above the second chance to copy the command.
 */
export default function HomePageShell() {
  const sources = demoSources();
  return (
    <main id="content">
      <Hero sources={sources}>
        <div className="hero__lead">
          <p>
            Kunai finds a stream on a third-party site, opens it in your video player and remembers
            where you stopped.
          </p>
          <div className="hero__phone">
            <Link className="button button--ink" href="/phone" prefetch={false}>
              Get it on your phone
            </Link>
            <SendLink />
          </div>
          <InstallBox id="install">
            Free and open source, no account. You also need{" "}
            <Link href="/docs/users/mpv-setup" prefetch={false}>
              mpv or VLC
            </Link>
            .
          </InstallBox>
        </div>
      </Hero>

      <section className="kinds" aria-label="What you can watch">
        {homeKinds.map((kind) => (
          <article key={kind.kind} data-kind={kind.kind}>
            <div className="kinds__field">
              <img
                src={`/demo/print-${kind.kind}.avif`}
                alt=""
                width={800}
                height={640}
                loading="lazy"
                decoding="async"
              />
            </div>
            <h2>
              <Link href={kind.guide} prefetch={false}>
                {kind.title}
              </Link>
            </h2>
            <p>{kind.line}</p>
            <KindButton kind={kind.kind}>Try it in the demo</KindButton>
          </article>
        ))}
      </section>

      <section className="band sources" aria-labelledby="sources">
        <div className="band__in">
          <h2 id="sources" className="big big--2">
            A site goes down. You keep watching.
          </h2>
          <p className="lead">
            Kunai can check several sources at once. If a stream stops, press r to try again or
            Shift+F for another source.
          </p>
          <SourceLine sources={sources.films.slice(0, 5)} />
          <p className="note">
            These are real sources, but nothing here is really down.{" "}
            <Link href="/docs/users/provider-status" prefetch={false}>
              See the latest check
            </Link>
          </p>
        </div>
      </section>

      <section className="band pocket" aria-labelledby="pocket">
        <div className="band__in">
          <Phones />
          <div>
            <h2 id="pocket" className="big big--2">
              Also on your phone
            </h2>
            <p className="lead">
              Kunai runs on an iPhone or an Android phone by itself. No computer has to be on.
            </p>
            <Link className="button button--ink" href="/phone" prefetch={false}>
              Get it on your phone
            </Link>
          </div>
        </div>
      </section>

      <section className="band share" aria-labelledby="share">
        <div className="band__in">
          <div>
            <h2 id="share" className="big big--2">
              Send someone this exact second
            </h2>
            <p className="lead">
              Press Ctrl+Shift+S in mpv to copy a link. Your friend opens it in Kunai, which finds a
              stream on their computer.
            </p>
          </div>
          <div>
            <ShareMoment />
            <p className="note">Sintel by Blender Foundation, CC BY.</p>
          </div>
        </div>
      </section>

      <section className="band remote" aria-labelledby="remote">
        <div className="band__in">
          <h2 id="remote" className="big big--2">
            Your terminal is the remote
          </h2>
          <p className="lead">
            The video plays in its own window. Control it from Kunai with a key or a click.
          </p>
          <ul>
            {homeKeys.map(({ keys, does }) => (
              <li key={does}>
                <span>
                  {keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
                {does}
              </li>
            ))}
          </ul>
          <Link className="link" href="/docs/users/commands-and-shortcuts" prefetch={false}>
            See every key
          </Link>
        </div>
      </section>

      <section className="view" aria-labelledby="offline">
        <Scene art={{ wide: "/demo/snow-wide.avif", tall: "/demo/snow-tall.webp" }} />
        <div className="band__in">
          <h2 id="offline" className="big big--2">
            Save it for the train
          </h2>
          <p className="lead">
            Type /download while a video plays. Later, with no connection, run this.
          </p>
          <code className="command">kunai --offline</code>
        </div>
      </section>

      <section className="band trust" aria-labelledby="trust">
        <div className="band__in">
          <h2 id="trust" className="big big--2">
            Before you paste a command
          </h2>
          <ul>
            {homeTrust.map((reason) => (
              <li key={reason.title}>
                <h3>{reason.title}</h3>
                <p>{reason.line}</p>
                <p className="actions">
                  {reason.links.map((link) => (
                    <a key={link.href} className="link" href={link.href}>
                      {link.label}
                    </a>
                  ))}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <SponsorStrip />

      <section className="band asked" aria-labelledby="questions">
        <div className="band__in">
          <h2 id="questions" className="big big--2">
            Questions about Kunai
          </h2>
          <div>
            {homeQuestions.map((item) => (
              <details key={item.question} name="questions">
                <summary>{item.question}</summary>
                <p>{item.answer}</p>
                <p>
                  <Link className="link" href={item.link.href} prefetch={false}>
                    {item.link.label}
                  </Link>
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="view end" aria-labelledby="end">
        <Scene
          art={{
            wide: "/brand/kanna/scenes/hero-wide.webp",
            tall: "/brand/kanna/scenes/hero-tall.webp",
          }}
        />
        <div className="band__in">
          <h2 id="end" className="big">
            Pick something to watch
          </h2>
          <InstallBox>
            Already watching?{" "}
            <Link href="/docs/users/continue-watching-and-new-episodes" prefetch={false}>
              Pick up where you stopped
            </Link>
            .
          </InstallBox>
        </div>
      </section>
    </main>
  );
}
