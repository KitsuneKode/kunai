import { loadProviderStatus, sourceLanterns } from "@/lib/provider-status";

import { SourceLanterns } from "./source-lanterns";

const DAY_MS = 86_400_000;
/** The check runs every day, so results older than this mean it has stopped running. */
const FRESH_MS = 3 * DAY_MS;

const when = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "UTC",
});

/** The daily check, drawn as the lanterns the Sources page in the terminal has. */
export async function ProviderStatusBoard() {
  const status = await loadProviderStatus();
  const lines = sourceLanterns(status);
  const all = lines.flatMap(({ lanterns }) => lanterns);
  const lit = all.filter(({ light }) => light === "lit").length;
  const checked = new Date(status.generatedAt);
  const old = Date.now() - checked.getTime() > FRESH_MS;
  return (
    <section className="source-sky not-prose" aria-label="Sources">
      <p>
        <strong>
          {lit} of {all.length} sources returned a stream in time
        </strong>
        <span>Last checked {when.format(checked)} UTC</span>
      </p>
      {old ? (
        <p>These results may be out of date. Check from your computer before changing settings.</p>
      ) : null}
      {lines.map((line) => (
        <SourceLanterns key={line.name} name={line.name} lanterns={line.lanterns} />
      ))}
    </section>
  );
}
