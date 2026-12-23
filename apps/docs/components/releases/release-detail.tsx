import { PageHead } from "@/components/layout/page-head";
import { ReleaseInstallPanel } from "@/components/releases/release-install-panel";
import { ReleaseSectionList } from "@/components/releases/release-sections";
import { ReleaseWithdrawnNotice } from "@/components/releases/release-withdrawn-notice";
import { MarkdownText } from "@/components/shared/markdown-text";
import {
  displaySectionsForRelease,
  githubReleaseUrl,
  releaseAssetsForDisplay,
  releaseDate,
  type ReleaseNotesArtifact,
} from "@/lib/release-notes";
import Link from "next/link";

const STATE = { published: "", staged: "Not published yet. ", withdrawn: "Withdrawn. " } as const;

export function ReleaseDetail({ release }: { readonly release: ReleaseNotesArtifact }) {
  const assets = releaseAssetsForDisplay(release);
  const githubUrl = githubReleaseUrl(release);

  return (
    <>
      <PageHead color="series" title={release.title}>
        <p className="lead">
          {STATE[release.status]}
          {releaseDate(release)}
        </p>
        <div className="actions">
          <Link className="link" href="/releases">
            All releases
          </Link>
          {githubUrl ? (
            <a className="link" href={githubUrl}>
              See it on GitHub
            </a>
          ) : null}
          <Link className="link" href="/feedback">
            Something got worse
          </Link>
        </div>
      </PageHead>
      <article className="kunai-home band band__in release">
        {release.summary.trim() ? (
          <div className="notes notes--lead">
            <MarkdownText>{release.summary}</MarkdownText>
          </div>
        ) : null}
        {release.status === "withdrawn" ? (
          <ReleaseWithdrawnNotice release={release} />
        ) : (
          <ReleaseInstallPanel release={release} />
        )}
        <ReleaseSectionList sections={displaySectionsForRelease(release)} />
        {assets.length > 0 ? (
          <section aria-labelledby="files">
            <h2 id="files" className="sub">
              Files and checksums
            </h2>
            <ul className="commands commands--files">
              {assets.map((asset) => (
                <li key={asset.name}>
                  <span>{asset.name}</span>
                  <code>{asset.sha256}</code>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </article>
    </>
  );
}
