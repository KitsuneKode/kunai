import { JsonLd } from "@/components/layout/json-ld";
import { stagePicture } from "@/components/stage/art";
import { Scene } from "@/components/stage/scene";
import { helpQuestionsUrl, helpSymptoms, HELP_PATH } from "@/lib/help-content";
import { pageBreadcrumbJsonLd } from "@/lib/json-ld";
import { buildPageMetadata } from "@/lib/page-metadata";
import { sceneSlots } from "@/lib/scene-slots";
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
    <main className="stage" id="content">
      <JsonLd data={pageBreadcrumbJsonLd("Help", HELP_PATH)} />
      <section className="stage-page">
        <Scene
          first
          className="stage-page__art"
          slot={sceneSlots.help}
          art={{ wide: stagePicture("cedar", "wide"), tall: stagePicture("cedar", "tall") }}
        />
        <div className="stage-in">
          <h1>What went wrong?</h1>
          <p>Pick what you see. The quickest fix comes first.</p>
          <div className="stage-symptoms">
            {helpSymptoms.map((symptom, index) => (
              <details key={symptom.id} name="symptom" open={index === 0}>
                <summary>{symptom.title}</summary>
                {/* Inside the answer, so a link to `/help#install` opens it without script. */}
                <ol className="stage-fixes" id={symptom.id}>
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
