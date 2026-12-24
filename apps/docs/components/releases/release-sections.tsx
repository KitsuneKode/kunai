import { MarkdownText } from "@/components/shared/markdown-text";
import type { ReleaseNotesSection } from "@/lib/release-notes";

export function ReleaseSectionList({
  sections,
}: {
  readonly sections: readonly ReleaseNotesSection[];
}) {
  return sections.map((section) => {
    const id = section.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    return (
      <section key={section.title} aria-labelledby={id}>
        <h2 id={id} className="sub">
          {section.title}
        </h2>
        <div className="notes">
          {/* `body` has bullets and prose in their written order; `items` only has the bullets. */}
          <MarkdownText>
            {section.body.trim()
              ? section.body
              : section.items.map((item) => `- ${item}`).join("\n")}
          </MarkdownText>
        </div>
      </section>
    );
  });
}
