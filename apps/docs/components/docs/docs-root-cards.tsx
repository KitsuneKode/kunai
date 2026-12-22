import { stagePicture } from "@/components/stage/art";
import { HELP_PATH } from "@/lib/help-content";
import Link from "next/link";

const DOORS = [
  {
    href: "/docs/users/getting-started",
    title: "Start watching",
    line: "Install and play a first title.",
    art: "moth",
  },
  {
    href: "/docs/users/commands-and-shortcuts",
    title: "Learn the keys",
    line: "Shortcuts and slash commands.",
    art: "orbit",
  },
  { href: HELP_PATH, title: "Fix a problem", line: "Start from what you see.", art: "cedar" },
] as const;

/** The three reasons people open the docs. */
export function DocsRootCards() {
  return (
    <div className="kunai-docs-doors not-prose">
      {DOORS.map((door) => (
        <Link key={door.href} href={door.href}>
          <img src={stagePicture(door.art, "door")} alt="" />
          <strong>{door.title}</strong>
          <span>{door.line}</span>
        </Link>
      ))}
    </div>
  );
}
