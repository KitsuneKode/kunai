import { codeMetadata } from "@/lib/code-metadata";
import { docsGithubRepoUrl } from "@/lib/docs-github";
import { markdownPath } from "@/lib/guide-markdown";
import { CANONICAL_INSTALL, NATIVE_INSTALL_PS1 } from "@/lib/install-commands";
import { provenance } from "@/lib/provenance";
import { publishedReleaseNotesArtifacts, releasePath } from "@/lib/release-notes";
import { docsSiteUrl } from "@/lib/site";
import { source } from "@/lib/source";
import { SUMMARY } from "@/lib/summary";

export const dynamic = "force-static";

type Guide = ReturnType<typeof source.getPages>[number];

/** What a person needs in their first hour, in order. */
const FIRST = [
  "install-and-update",
  "getting-started",
  "provider-status",
  "playback-and-recovery",
  "kunai-and-ani-cli",
];

function guide(slug: string): Guide {
  const page = source.getPage(["users", slug]);
  if (!page) throw new Error(`llms.txt names a guide that is gone: ${slug}`);
  return page;
}

/** The Markdown of a guide, which an assistant can read without the page around it. */
const guideLine = (page: Guide) =>
  `- [${page.data.title}](${docsSiteUrl}${markdownPath(page.url)}): ${page.data.description}`;

export async function GET() {
  const pages = source.getPages();
  const first = new Set(FIRST.map((slug) => guide(slug).url));
  const releases = publishedReleaseNotesArtifacts();
  const lines = [
    "# Kunai",
    "",
    `> ${SUMMARY}`,
    "",
    `@doc-version: ${codeMetadata.cliVersion}`,
    `@cli-source-revision: ${provenance.cliSourceRevision}`,
    `@synced-at: ${provenance.syncedAt}`,
    "",
    "## Facts",
    "",
    `- Install on Linux and macOS: \`${CANONICAL_INSTALL}\``,
    `- Install on Windows (PowerShell): \`${NATIVE_INSTALL_PS1}\``,
    "- Linux is supported. macOS and Windows x64 are in beta. Windows ARM64 and Android in Termux are experimental.",
    "- MIT licensed, with no paid tier. Usage counting is off until a person turns it on.",
    "- Kunai hosts no video. Availability, quality and subtitles depend on the third-party sites.",
    `- Source code: ${docsGithubRepoUrl()}`,
    "",
    "## Start here",
    "",
    ...FIRST.map((slug) => guideLine(guide(slug))),
    `- [Help](${docsSiteUrl}/help): What to press when something goes wrong, by symptom`,
    `- [Privacy](${docsSiteUrl}/privacy): What leaves your computer, what this site sends, and third parties`,
    `- [Sponsor Kunai](${docsSiteUrl}/support): Where sponsors appear, what the money is for, and ways to help for free`,
    "",
    "## Guides",
    "",
    `- [All guides in one file](${docsSiteUrl}/llms-full.txt): Every guide, as plain text`,
    ...pages.filter((page) => !first.has(page.url)).map(guideLine),
    "",
    "## Project",
    "",
    `- [Kunai](${docsSiteUrl}/): What it does, a demo to try in the browser, and the install command`,
    `- [Release notes](${docsSiteUrl}/releases): What changed in each version`,
    ...releases.map(
      (release) =>
        `- [${release.title}](${docsSiteUrl}${releasePath(release.tag)}): ${release.tag}`,
    ),
    `- [Feedback](${docsSiteUrl}/feedback): Report a bug or a broken source, or suggest something`,
    `- [Usage analytics](${docsSiteUrl}/analytics): Public counts, from people who said yes`,
    "",
  ];

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Robots-Tag": "noindex",
    },
  });
}
