import { IconCheck, IconMinus } from "@tabler/icons-react";

const BROWSER_ROWS = [
  "Heavy browser tabs competing for RAM and CPU while video plays",
  "Popup overlays, ad-blocker nag screens, and broken third-party embeds",
  "Manual site-hopping whenever a mirror stalls, buffers, or disappears",
  "Watch progress scattered across sites, profiles, and browser history",
] as const;

const KUNAI_ROWS = [
  "Native terminal binary handing streams directly to hardware-decoded mpv",
  "Anime, movies, TV series, and YouTube in one keyboard-and-mouse shell — zero ads",
  "Automatic failover and one-key /fallback without restarting your player",
  "Local SQLite history, Up Next, subtitles, AniSkip, and offline downloads",
] as const;

type HomeWhyTerminalProps = {
  readonly providerCount: number;
};

/**
 * Contrasts terminal playback in mpv against browser-tab streaming without
 * invented percentages. Server-rendered, zero client JS.
 */
export function HomeWhyTerminal({ providerCount }: HomeWhyTerminalProps) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <div className="kunai-surface-shell">
        <div className="kunai-surface-shell__inner flex h-full flex-col p-6 md:p-7">
          <p className="kunai-step-meta m-0 tracking-[0.12em] uppercase">
            Browser + streaming sites
          </p>
          <ul className="m-0 mt-5 flex list-none flex-col gap-3.5 p-0">
            {BROWSER_ROWS.map((item) => (
              <li
                key={item}
                className="text-fd-muted-foreground flex items-start gap-3 text-sm leading-relaxed"
              >
                <IconMinus
                  className="text-fd-muted-foreground mt-0.5 size-4 shrink-0"
                  stroke={1.75}
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="kunai-surface-shell kunai-surface-shell--featured">
        <div className="kunai-surface-shell__inner flex h-full flex-col p-6 md:p-7">
          <div className="flex items-center justify-between gap-3">
            <p className="kunai-step-label m-0">Kunai + mpv</p>
            <span className="text-fd-muted-foreground rounded-full border border-[var(--kunai-line)] px-2.5 py-0.5 font-mono text-xs tabular-nums">
              {providerCount} direct providers
            </span>
          </div>
          <ul className="m-0 mt-5 flex list-none flex-col gap-3.5 p-0">
            {KUNAI_ROWS.map((item) => (
              <li
                key={item}
                className="text-fd-foreground flex items-start gap-3 text-sm leading-relaxed"
              >
                <IconCheck
                  className="mt-0.5 size-4 shrink-0 text-[var(--kunai-ok)]"
                  stroke={2}
                  aria-hidden="true"
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
