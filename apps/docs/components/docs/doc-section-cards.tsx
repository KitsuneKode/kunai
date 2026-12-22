import { getDocHubGroup, type DocHubGroupId } from "@/lib/doc-hub";
import Link from "next/link";

/** Every guide in one group, as a plain list: the names do the choosing. */
export function DocSectionCards({ group }: { readonly group: DocHubGroupId }) {
  const section = getDocHubGroup(group);
  if (!section) return null;

  return (
    <section className="not-prose my-8">
      <h2 className="kunai-type-title m-0 mb-3">{section.title}</h2>
      <ul className="kunai-docs-links">
        {section.items.map((item) => (
          <li key={item.href}>
            <Link href={item.href}>
              <strong>{item.title}</strong>
              <span>{item.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
