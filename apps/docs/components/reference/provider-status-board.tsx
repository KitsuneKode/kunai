import { loadProviderStatus, sourceLanterns } from "@/lib/provider-status";

import { SourceLanterns } from "./source-lanterns";

function checkedAgo(iso: string): string {
  const hours = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000));
  if (hours < 1) return "just now";
  if (hours < 48) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** The daily check, drawn as the lanterns the Sources page in the terminal has. */
export async function ProviderStatusBoard() {
  const status = await loadProviderStatus();
  const lines = sourceLanterns(status);
  const all = lines.flatMap(({ lanterns }) => lanterns);
  const lit = all.filter(({ light }) => light === "lit").length;
  return (
    <section className="source-sky not-prose" aria-label="Sources">
      <p>
        <strong>
          {lit} of {all.length} lit
        </strong>
        <span>Checked {checkedAgo(status.generatedAt)}</span>
      </p>
      {lines.map((line) => (
        <SourceLanterns key={line.name} name={line.name} lanterns={line.lanterns} />
      ))}
    </section>
  );
}
