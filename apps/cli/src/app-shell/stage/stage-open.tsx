// Home before anything has been watched: a place to type, and nothing else
//
// The search field itself stays where the browse surface mounts it, right under
// this, so the first letter lands in it and never in a second copy.

import { loadDiscoverySection } from "@/app/discover/discovery-lists";
import type { ShellMode } from "@/domain/types";
import { Box } from "ink";
import React, { useEffect, useState } from "react";

import { plainTimerAllowed } from "../plain-mode";
import { supportsStageBackdrop } from "./stage-backdrop";
import { StageTitle } from "./stage-title";

/** One real title per lane, so the field shows what belongs in it. */
export const OPEN_EXAMPLES = {
  series: "like Dune",
  anime: "like Frieren",
  youtube: "like lofi radio",
} as const satisfies Record<ShellMode, string>;

export function StageOpen({
  prompt,
  width,
  rows,
}: {
  readonly prompt: string;
  readonly width: number;
  /** Rows of the whole surface. */
  readonly rows: number;
}) {
  return (
    <Box flexDirection="column" flexShrink={0}>
      <Box height={Math.max(0, Math.round(rows * 0.3))} />
      <StageTitle title={prompt} width={width} size={rows >= 28 ? 4 : 3} />
      <Box height={rows >= 18 ? 1 : 0} />
    </Box>
  );
}

/**
 * The wide picture of what is popular now, behind the empty search. The same
 * list ↓ opens, so asking for it here also has it ready.
 */
export function useOpenArtwork(
  mode: ShellMode,
  options: { readonly wanted: boolean },
): { readonly backdropUrl: string } | undefined {
  const [found, setFound] = useState<{ readonly mode: ShellMode; readonly backdropUrl: string }>();
  const { wanted } = options;
  useEffect(() => {
    if (!wanted || !supportsStageBackdrop() || !plainTimerAllowed("decorative")) return;
    const controller = new AbortController();
    void loadDiscoverySection(mode, controller.signal)
      .then((section) => {
        const backdropUrl = section.results.find((result) => result.artwork?.backdropUrl)?.artwork
          ?.backdropUrl;
        if (backdropUrl && !controller.signal.aborted) setFound({ mode, backdropUrl });
        return undefined;
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [mode, wanted]);
  return wanted && found?.mode === mode ? found : undefined;
}
