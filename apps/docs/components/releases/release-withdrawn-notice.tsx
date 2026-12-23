import { latestReleaseNotesArtifact, type ReleaseNotesArtifact } from "@/lib/release-notes";
import Link from "next/link";

type ReleaseWithdrawnNoticeProps = {
  readonly release: ReleaseNotesArtifact;
};

/**
 * The visible half of a withdrawal.
 *
 * Step 4 of the withdraw runbook (`.docs/release-reliability-gate.md`) names the
 * docs site as one of the three surfaces a withdrawal has to reach, on the
 * grounds that "a withdrawn version that is withdrawn silently gets reinstalled
 * from a cached tarball, a pinned CI file, or a blog post". Someone arriving
 * here is arriving from exactly one of those, so this has to say *what to do*,
 * not merely that something is wrong: upgrade if they are not on it, roll back
 * if they are.
 *
 * It replaces the install panel rather than sitting beside it — a page that
 * warns you off a version while still offering a copy button for it is worse
 * than one that does neither.
 */
export function ReleaseWithdrawnNotice({ release }: ReleaseWithdrawnNoticeProps) {
  const latest = latestReleaseNotesArtifact();
  const isLatest = latest?.tag === release.tag;

  return (
    <aside role="note" aria-labelledby="withdrawn-heading" className="warn">
      <h2 id="withdrawn-heading">Withdrawn: do not install {release.tag}</h2>
      <p>
        This release was pulled after publication. It is kept here so links to it still explain
        themselves, but it is no longer a supported version.
      </p>
      <ul>
        <li>
          Already on {release.tag}? Run <code>kunai rollback</code> to restore the previously
          installed version.
        </li>
        <li>
          {latest && !isLatest ? (
            <>
              Otherwise install{" "}
              <Link href={`/releases/${latest.tag}`} className="link">
                {latest.tag}
              </Link>
              , the current release.
            </>
          ) : (
            <>
              Otherwise see{" "}
              <Link href="/releases" className="link">
                all releases
              </Link>{" "}
              for the current version.
            </>
          )}
        </li>
      </ul>
    </aside>
  );
}
