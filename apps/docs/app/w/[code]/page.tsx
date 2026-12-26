import { InstallBox } from "@/components/home/install-box";
import { PageHead } from "@/components/layout/page-head";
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
  const { room } = shared.ref;
  return {
    ...buildPageMetadata({
      title: room ? `Watch ${title} together` : `${title}, shared with you`,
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

/** The page takes the color of its card. */
const COLOR = { movie: "films", series: "series", anime: "anime", video: "youtube" } as const;

function ValidShareLanding({ shared }: { readonly shared: ParsedKunaiShare }) {
  const { ref, action } = shared;
  const title = titleFor(ref);
  const start = startFor(ref);
  const poster = shared.presentation?.posterUrl;

  return (
    <main id="content">
      <PageHead color={COLOR[ref.kind]} title={title}>
        <p className="lead">
          {positionFor(ref)}
          {start ? `, ${start}` : ""}
          {ref.anchor.by === "search" ? (
            <>
              <br />
              Kunai will search for this title and open the first match.
            </>
          ) : null}
          {ref.room ? (
            <>
              <br />
              This is an invitation to watch it together. You each play your own copy, and play,
              pause and jumps are shared.
            </>
          ) : null}
        </p>
        <div className="actions">
          <a className="button button--ink" href={encodePlaybackTargetRef(ref, action)}>
            {action === "download"
              ? "Download in Kunai"
              : ref.room
                ? "Join in Kunai"
                : "Open in Kunai"}
          </a>
        </div>
      </PageHead>
      <section className="band">
        <div className="band__in shared">
          <div>
            <h2 className="big big--2">No Kunai yet?</h2>
            <p>Install Kunai and copy this link. Then type /watch in Kunai.</p>
            <InstallBox />
            <p className="note">
              {ref.room
                ? "This page stores nothing. Anyone with the link can join the room. "
                : "This page stores nothing. Anyone with the link can see the title. "}
              <Link href={ref.room ? "/docs/users/watch-together" : "/docs/users/share-links"}>
                {ref.room ? "How watching together works" : "How sharing works"}
              </Link>
            </p>
          </div>
          {poster ? <img className="shared__poster" src={poster} alt="" /> : null}
        </div>
      </section>
    </main>
  );
}

function InvalidShareLanding() {
  return (
    <main id="content">
      <PageHead color="youtube" title="This share link is incomplete">
        <p className="lead">
          Part of it was lost when it was copied. Ask for the whole link again.
        </p>
        <div className="actions">
          <Link className="button button--ink" href="/">
            Kunai home
          </Link>
        </div>
      </PageHead>
    </main>
  );
}
