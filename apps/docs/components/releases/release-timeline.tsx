import {
  releaseDate,
  releaseOneLineSummary,
  releasePath,
  type ReleaseNotesArtifact,
} from "@/lib/release-notes";
import Link from "next/link";

function Versions({
  id,
  title,
  note,
  releases,
  link,
}: {
  readonly id: string;
  readonly title: string;
  readonly note?: React.ReactNode;
  readonly releases: readonly ReleaseNotesArtifact[];
  readonly link: string;
}) {
  if (releases.length === 0) return null;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="sub big big--2">
        {title}
      </h2>
      {note ? <p className="sub">{note}</p> : null}
      <ol className="rows versions">
        {releases.map((release) => (
          <li key={release.tag}>
            <h3>
              <Link href={releasePath(release.tag)} title={release.title}>
                {release.tag}
              </Link>
            </h3>
            <div>
              {release.date ? <p className="versions__date">{releaseDate(release)}</p> : null}
              <p>{releaseOneLineSummary(release)}</p>
            </div>
            <Link
              className="link"
              href={releasePath(release.tag)}
              aria-label={`${link}: ${release.tag}`}
            >
              {link}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ReleaseTimeline({
  releases,
}: {
  readonly releases: readonly ReleaseNotesArtifact[];
}) {
  const of = (status: ReleaseNotesArtifact["status"]) =>
    releases.filter((release) => release.status === status);
  const [latest, ...earlier] = of("published");

  if (releases.length === 0) return <p>No releases yet.</p>;
  return (
    <div className="grid gap-20">
      <Versions id="next" title="Next" releases={of("staged")} link="Preview" />
      <Versions
        id="latest"
        title="Latest"
        releases={latest ? [latest] : []}
        link="Read the notes"
      />
      <Versions id="earlier" title="Earlier" releases={earlier} link="Read the notes" />
      {/* Kept on this page so the warning is visible without knowing which link to open. */}
      <Versions
        id="withdrawn"
        title="Withdrawn"
        note={
          <>
            Do not install these. If you already have one, run <code>kunai rollback</code>.
          </>
        }
        releases={of("withdrawn")}
        link="See why"
      />
    </div>
  );
}
