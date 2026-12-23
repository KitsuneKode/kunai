import { JsonLd } from "@/components/layout/json-ld";
import { PageHead } from "@/components/layout/page-head";
import { helpQuestionsUrl, helpSymptoms, HELP_PATH } from "@/lib/help-content";
import { pageBreadcrumbJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import type { Metadata } from "next";
import Link from "next/link";

export const dynamic = "force-static";

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai not working? Fix playback, subtitles and installs",
  absoluteTitle: true,
  description:
    "What to press when a title won't play in Kunai, the player never opens, posters are missing, subtitles are wrong or an install fails, and how to report the rest.",
  path: HELP_PATH,
  socialImage: "segment",
});

export default function HelpPage() {
  return (
    <main id="content" data-kind="youtube">
      <JsonLd data={pageBreadcrumbJsonLd("Help", HELP_PATH)} />
      <PageHead color="youtube" print="transmitter" title="What went wrong?">
        <p className="lead">Pick what you see. The quickest fix comes first.</p>
      </PageHead>
      <section className="band" style={{ paddingTop: "3rem" }}>
        <div className="band__in">
          <div className="symptoms">
            {helpSymptoms.map((symptom, index) => (
              <details key={symptom.id} name="symptom" open={index === 0}>
                <summary>{symptom.title}</summary>
                {/* Inside the answer, so a link to `/help#install` opens it without script. */}
                <ol id={symptom.id}>
                  {symptom.fixes.map((fix) => (
                    <li key={fix.press}>
                      <kbd>{fix.press}</kbd>
                      <p>{fix.does}</p>
                    </li>
                  ))}
                </ol>
                <p>
                  <Link className="link" href={symptom.more.href}>
                    {symptom.more.label}
                  </Link>
                </p>
              </details>
            ))}
          </div>
          <p className="lead">
            Have a question instead?{" "}
            <a className="link" href={helpQuestionsUrl}>
              Ask in GitHub Discussions
            </a>
          </p>
        </div>
      </section>
    </main>
  );
}
