import { docNavEntries, type DocNavGroup } from "@/lib/doc-navigation";
import Link from "next/link";

const LIMIT = 4;

/** What to read next: the other guides in the same part of the docs. */
export function RelatedDocLinks({
  group,
  currentHref,
}: {
  readonly group: DocNavGroup;
  readonly currentHref: string;
}) {
  const related = docNavEntries
    .filter((entry) => entry.group === group && entry.href !== currentHref)
    .slice(0, LIMIT);
  if (related.length === 0) return null;

  return (
    <nav aria-labelledby="related" className="guides not-prose">
      <h2 id="related">Related guides</h2>
      <ul>
        {related.map((entry) => (
          <li key={entry.href}>
            <Link href={entry.href}>
              <strong>{entry.title}</strong>
              <span>{entry.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
