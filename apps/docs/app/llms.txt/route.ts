import { codeMetadata } from "@/lib/code-metadata";
import { docsGithubRepoUrl } from "@/lib/docs-github";
import { CANONICAL_INSTALL, NATIVE_INSTALL_PS1 } from "@/lib/install-commands";
import { provenance } from "@/lib/provenance";
import { publishedReleaseNotesArtifacts, releasePath } from "@/lib/release-notes";
import { docsSiteUrl } from "@/lib/site";
import { source } from "@/lib/source";

export const dynamic = "force-static";

export async function GET() {
  const pages = source.getPages();
  const releases = publishedReleaseNotesArtifacts();
  const lines = [
    "# Kunai",
    "",
    "> Kunai is a free, open-source terminal program for Linux, macOS and Windows. It searches anime, films, series and YouTube, finds a stream on third-party sites, checks it, and opens it in mpv or VLC.",
    "",
    `@doc-version: ${codeMetadata.cliVersion}`,
    `@cli-source-revision: ${provenance.cliSourceRevision}`,
    `@synced-at: ${provenance.syncedAt}`,
    "",
    "## Facts",
    "",
    `- Install on Linux and macOS: \`${CANONICAL_INSTALL}\``,
    `- Install on Windows (PowerShell): \`${NATIVE_INSTALL_PS1}\``,
    "- Needs mpv or VLC. YouTube needs mpv and yt-dlp. Downloads need yt-dlp.",
    "- Linux is supported. macOS and Windows x64 are in beta. Windows ARM64 and Android in Termux are experimental.",
    "- MIT licensed, with no account and no paid tier. Usage counting is off until a person turns it on.",
    "- Kunai hosts no video. Availability, quality and subtitles depend on the third-party sites.",
    `- Source code: ${docsGithubRepoUrl()}`,
    "",
    "## Pages",
    "",
    `- [All guides in one file](${docsSiteUrl}/llms-full.txt): Every page below, as plain text`,
    `- [Kunai](${docsSiteUrl}/): What it does, a recording of it, and the install command`,
    `- [Help](${docsSiteUrl}/help): What to press when something goes wrong, by symptom`,
    ...pages.map(
      (page) => `- [${page.data.title}](${docsSiteUrl}${page.url}): ${page.data.description}`,
    ),
    "",
    "## Project",
    "",
    `- [Release notes](${docsSiteUrl}/releases): What changed in each version`,
    ...releases.map(
      (release) =>
        `- [${release.title}](${docsSiteUrl}${releasePath(release.tag)}): ${release.tag}`,
    ),
    `- [Feedback](${docsSiteUrl}/feedback): Report a bug or a broken source, or suggest something`,
    `- [Usage analytics](${docsSiteUrl}/analytics): Public counts, from people who said yes`,
    `- [Privacy](${docsSiteUrl}/privacy): What leaves your machine, what this site sends, and third parties`,
    `- [Support Kunai](${docsSiteUrl}/support): Sponsor the project, or help for free`,
    "",
  ];

  return new Response(lines.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}
