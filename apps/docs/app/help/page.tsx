import { stagePicture } from "@/components/stage/art";
import { helpQuestionsUrl, helpSymptoms, HELP_PATH } from "@/lib/help-content";
import { buildPageMetadata } from "@/lib/page-metadata";
import type { Metadata } from "next";
import Link from "next/link";

export const dynamic = "force-static";

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai help: fix playback, pictures, subtitles and installs",
  absoluteTitle: true,
  description:
    "What to press when a title won't play in Kunai, the player never opens, posters are missing, subtitles are wrong or an install fails, and how to report the rest.",
  path: HELP_PATH,
});

export default function HelpPage() {
  return (
    <main className="stage">
      <section className="stage-page">
        <div className="stage-page__art" aria-hidden="true">
          <picture>
            <source media="(max-width: 860px)" srcSet={stagePicture("cedar", "tall")} />
            <img src={stagePicture("cedar", "wide")} alt="" fetchPriority="high" />
          </picture>
        </div>
        <div className="stage-in">
          <h1>What went wrong?</h1>
          <p>Pick what you see. The quickest fix comes first.</p>
          <div className="stage-symptoms">
            {helpSymptoms.map((symptom, index) => (
              <details key={symptom.id} id={symptom.id} name="symptom" open={index === 0}>
                <summary>{symptom.title}</summary>
                <ol className="stage-fixes">
                  {symptom.fixes.map((fix) => (
                    <li key={fix.press}>
                      <kbd>{fix.press}</kbd>
                      <p>{fix.does}</p>
                    </li>
                  ))}
                </ol>
                <p className="stage-more">
                  <Link href={symptom.more.href}>{symptom.more.label}</Link>
                </p>
              </details>
            ))}
          </div>
          <p className="stage-more" style={{ paddingTop: "1.6rem" }}>
            Have a question instead? <a href={helpQuestionsUrl}>Ask in GitHub Discussions</a>.
          </p>
        </div>
      </section>
    </main>
  );
}
