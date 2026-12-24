import type { Kind } from "@/lib/demo/titles";
import { HELP_PATH } from "@/lib/help-content";
import Link from "next/link";

const DOORS = [
  {
    href: "/docs/users/getting-started",
    title: "Play your first film",
    line: "Open Kunai, search for Dune and start playback.",
    color: "films",
  },
  {
    href: "/docs/users/commands-and-shortcuts",
    title: "Find a shortcut",
    line: "Look up the keys for subtitles, episodes and sources.",
    color: "series",
  },
  {
    href: HELP_PATH,
    title: "Fix a problem",
    line: "Fix a missing player, an empty search or a frozen picture.",
    color: "youtube",
  },
] as const satisfies readonly { readonly color: Kind; readonly [key: string]: string }[];

/** The three reasons people open the docs. */
export function DocsRootCards() {
  return (
    <div className="doors not-prose">
      {DOORS.map((door) => (
        <Link key={door.href} href={door.href} data-kind={door.color}>
          <strong>{door.title}</strong>
          <span>{door.line}</span>
        </Link>
      ))}
    </div>
  );
}
