import { KunaiFox } from "@/components/brand/kunai-fox";
import { codeMetadata } from "@/lib/code-metadata";
import { provenance } from "@/lib/provenance";
import Link from "next/link";

export function DocsSidebarBanner() {
  const revision =
    provenance.cliSourceRevision && provenance.cliSourceRevision !== "unknown"
      ? provenance.cliSourceRevision
      : null;
  const commitUrl = revision ? `https://github.com/KitsuneKode/kunai/commit/${revision}` : null;

  return (
    <div
      data-sidebar-banner
      className="kunai-sidebar-banner mb-3 flex flex-col gap-2 border-b border-[var(--kunai-line)] pb-3"
    >
      <div className="flex items-center gap-2">
        <KunaiFox pose="wait" size={36} />
        <p className="text-fd-muted-foreground m-0 text-xs leading-relaxed tabular-nums">
          <Link
            href="/releases"
            className="text-fd-foreground font-medium underline-offset-4 hover:underline"
          >
            v{codeMetadata.version}
          </Link>
          {revision && commitUrl ? (
            <>
              {", built from "}
              <a
                href={commitUrl}
                className="text-fd-muted-foreground underline-offset-4 hover:underline"
                rel="noreferrer"
                target="_blank"
              >
                {revision.slice(0, 7)}
              </a>
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
}
