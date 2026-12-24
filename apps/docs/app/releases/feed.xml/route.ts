import { releaseFeed } from "@/lib/release-feed";
import { releaseNotesArtifacts } from "@/lib/release-notes";

export const dynamic = "force-static";

export function GET() {
  return new Response(releaseFeed(releaseNotesArtifacts), {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
}
