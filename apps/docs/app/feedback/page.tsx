import { PageHead } from "@/components/layout/page-head";
import {
  docsGithubDiscussionsUrl,
  docsGithubIssueTemplateUrl,
  docsGithubIssuesUrl,
} from "@/lib/docs-github";
import { HELP_PATH } from "@/lib/help-content";
import { buildPageMetadata } from "@/lib/page-metadata";
import type { Metadata } from "next";
import Link from "next/link";

export const dynamic = "force-static";

export const metadata: Metadata = buildPageMetadata({
  title: "Kunai feedback: report a bug, provider issue, or idea",
  absoluteTitle: true,
  description:
    "Report a Kunai bug, a broken third-party provider, or a feature idea through the GitHub issue templates, and see what to attach so the report can be acted on.",
  socialDescription:
    "Report bugs, provider issues, or feature ideas for Kunai via GitHub issue templates.",
  noindex: true,
  path: "/feedback",
});

const ACTIONS = [
  {
    title: "A source is broken",
    body: "Search works but a title will not play.",
    cta: "Report a source",
    href: docsGithubIssueTemplateUrl("provider_issue.yml"),
  },
  {
    title: "Something else is broken",
    body: "A crash, a wrong resume point, a screen that makes no sense.",
    cta: "Report a bug",
    href: docsGithubIssueTemplateUrl("bug_report.yml"),
  },
  {
    title: "Kunai should do something new",
    body: "Say what you were trying to do.",
    cta: "Suggest it",
    href: docsGithubIssueTemplateUrl("feature_request.yml"),
  },
  {
    title: "Someone may have said it already",
    body: "Add what you saw to an open report.",
    cta: "Browse open issues",
    href: docsGithubIssuesUrl(),
  },
  {
    title: "Just a question",
    body: "Ask other people who use Kunai.",
    cta: "Open Discussions",
    href: docsGithubDiscussionsUrl(),
  },
] as const;

export default function FeedbackPage() {
  return (
    <main id="content">
      <PageHead color="youtube" print="transmitter" title="Tell us what happened">
        <p className="lead">
          Reports live on GitHub. If you want to keep watching first,{" "}
          <Link className="link" href={HELP_PATH}>
            get help
          </Link>
          .
        </p>
      </PageHead>
      <section className="band">
        <div className="band__in">
          <ul className="rows">
            {ACTIONS.map((action) => (
              <li key={action.href}>
                <h2>{action.title}</h2>
                <p>{action.body}</p>
                <a className="link" href={action.href} target="_blank" rel="noreferrer">
                  {action.cta}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </li>
            ))}
          </ul>
          <p className="lead">
            Reporting a problem? Run <code>/export-diagnostics</code> in Kunai first and attach the
            file. It leaves out stream links. Read it before you share it.
          </p>
        </div>
      </section>
    </main>
  );
}
