import { getDocHubGroup, type DocHubGroupId } from "@/lib/doc-hub";
import Link from "next/link";

/** Every guide in one group, as a plain list: the names do the choosing. */
export function DocSectionCards({ group }: { readonly group: DocHubGroupId }) {
  const section = getDocHubGroup(group);
  if (!section) return null;

  return (
    <section className="guides not-prose">
      <h2>{section.title}</h2>
      <ul>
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
