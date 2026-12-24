import Link from "next/link";

export const SEARCH_FALLBACK_LINKS = [
  { name: "Play your first film", href: "/docs/users/getting-started" },
  { name: "Troubleshooting", href: "/docs/users/troubleshooting" },
  { name: "Keyboard shortcuts", href: "/docs/users/commands-and-shortcuts" },
  { name: "Install or update Kunai", href: "/docs/users/install-and-update" },
  { name: "All guides", href: "/docs" },
] as const;

export function KunaiSearchEmpty({ query }: { readonly query: string }) {
  return (
    <div className="text-fd-muted-foreground flex flex-col gap-4 p-4 text-sm">
      <p>
        {query.trim().length > 0
          ? `Nothing matches “${query}”. Try a shorter word, or open a guide:`
          : "Type to search, or open a guide:"}
      </p>
      <ul className="grid gap-2">
        {SEARCH_FALLBACK_LINKS.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="text-fd-primary hover:underline">
              {link.name}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Shown while a search is in flight, in place of the "no matches" copy.
 *
 * The static index is one file the browser downloads on the first keystroke,
 * so there is a real window — longer on a cold cache than any per-query
 * round-trip would be — where the list is legitimately empty. Rendering "no
 * docs matched" during it tells the reader their search failed when it has not
 * even run, which is worse than saying nothing.
 */
export function KunaiSearchLoading({ query }: { readonly query: string }) {
  return (
    <div className="text-fd-muted-foreground flex items-center gap-3 p-4 text-sm">
      <span
        aria-hidden
        className="border-fd-muted-foreground/30 border-t-fd-primary size-4 animate-spin rounded-full border-2"
      />
      <p aria-live="polite">Searching for &ldquo;{query.trim()}&rdquo;&hellip;</p>
    </div>
  );
}
