import { notFound } from "next/navigation";

export const dynamic = "force-static";

/** How a search engine checks that `bun run indexnow` speaks for this site. No key, no file. */
export function GET(): Response {
  const key = process.env.INDEXNOW_KEY?.trim();
  if (!key) notFound();
  return new Response(key, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
