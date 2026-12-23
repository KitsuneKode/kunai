import { CopyButton } from "@/components/ui/copy-button";
import { CANONICAL_INSTALL, NATIVE_INSTALL_PS1 } from "@/lib/install-commands";
import type { ReleaseNotesArtifact } from "@/lib/release-notes";

/** How to get Kunai, and this exact version of it when it was published. */
export function ReleaseInstallPanel({ release }: { readonly release: ReleaseNotesArtifact }) {
  const commands = [
    ["Linux and macOS", CANONICAL_INSTALL],
    ["Windows PowerShell", NATIVE_INSTALL_PS1],
    ...(release.status === "published"
      ? [
          ["This version, from npm", release.install.npm],
          ["This version, without installing", release.install.bunx],
        ]
      : []),
  ] as const;

  return (
    <section aria-labelledby="release-install">
      <h2 id="release-install" className="sub">
        Install
      </h2>
      <ul className="commands">
        {commands.map(([label, command]) => (
          <li key={label}>
            <span>{label}</span>
            <code>{command}</code>
            <CopyButton text={command ?? ""} label={`release-${label}`} />
          </li>
        ))}
      </ul>
    </section>
  );
}
