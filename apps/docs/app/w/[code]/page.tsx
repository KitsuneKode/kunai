import { stagePicture } from "@/components/stage/art";
import { InstallBox } from "@/components/stage/install-box";
import { buildPageMetadata } from "@/lib/page-metadata";
import { positionFor, startFor, titleFor } from "@/lib/share-presentation";
import {
  decodePlaybackTargetWebCode,
  encodePlaybackTargetRef,
  type ParsedKunaiShare,
} from "@kunai/types";
import type { Metadata } from "next";
import Link from "next/link";

type SharePageProps = {
  readonly params: Promise<{ readonly code: string }>;
};

export async function generateMetadata({ params }: SharePageProps): Promise<Metadata> {
  const { code } = await params;
  const shared = decodePlaybackTargetWebCode(code);
  if (!shared) return { title: "Invalid share link", robots: { index: false, follow: false } };
  const title = titleFor(shared.ref);
  return {
    ...buildPageMetadata({
      title: `${title} · shared with Kunai`,
      description: `${positionFor(shared.ref)}. Open it in Kunai, or install Kunai first.`,
      path: `/w/${code}`,
      socialImage: "segment",
    }),
    robots: { index: false, follow: false },
  };
}

export default async function SharePage({ params }: SharePageProps) {
  const { code } = await params;
  const shared = decodePlaybackTargetWebCode(code);
  return shared ? <ValidShareLanding shared={shared} /> : <InvalidShareLanding />;
}

function ValidShareLanding({ shared }: { readonly shared: ParsedKunaiShare }) {
  const { ref, action } = shared;
  const title = titleFor(ref);
  const start = startFor(ref);
  const poster = shared.presentation?.posterUrl;

  return (
    <main id="content" className="stage">
      <section className="stage-page stage-shared">
        <ShareArt />
        <div className="stage-in">
          <div>
            <h1>{title}</h1>
            <p>
              {positionFor(ref)}
              {start ? `, ${start}` : ""}
              {ref.anchor.by === "search" ? (
                <>
                  <br />
                  Kunai will search for this title and open the first match.
                </>
              ) : null}
            </p>
            <a className="stage-button" href={encodePlaybackTargetRef(ref, action)}>
              {action === "download" ? "Download in Kunai" : "Open in Kunai"}
            </a>
            <h2>No Kunai yet?</h2>
            <p>Install Kunai and copy this link. Then type /watch in Kunai.</p>
            <InstallBox />
            <p className="stage-fine">
              This page stores nothing. Anyone with the link can see the title.{" "}
              <Link href="/docs/users/share-links">How sharing works</Link>
            </p>
          </div>
          {poster ? <img className="stage-shared__poster" src={poster} alt="" /> : null}
        </div>
      </section>
    </main>
  );
}

function ShareArt() {
  return (
    <div className="stage-page__art" aria-hidden="true">
      <picture>
        <source media="(max-width: 860px)" srcSet={stagePicture("lantern", "tall")} />
        <img src={stagePicture("lantern", "wide")} alt="" fetchPriority="high" />
      </picture>
    </div>
  );
}

function InvalidShareLanding() {
  return (
    <main id="content" className="stage">
      <section className="stage-page stage-shared">
        <ShareArt />
        <div className="stage-in">
          <div>
            <h1>This share link is incomplete</h1>
            <p>Part of it was lost when it was copied. Ask for the whole link again.</p>
            <Link className="stage-button" href="/">
              Kunai home
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}
