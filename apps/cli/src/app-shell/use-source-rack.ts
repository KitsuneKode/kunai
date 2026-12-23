import type { Container } from "@/container";
import {
  providerMetadataMatchesLane,
  providerPickerLanesForTitle,
  providerPriorityForLane,
  resolveProviderLaneFromMetadata,
} from "@/domain/provider-lane";
import { resolveTitleLaneEligibility } from "@/domain/provider-lane-contract";
import type { OverlayState, SessionState } from "@/domain/session/SessionState";
import { loadPublishedCheck, type PublishedCheck } from "@/services/playback/published-check";
import { recordSourceOutcome } from "@/services/playback/record-source-outcome";
import { checkSources, type SourceCheck } from "@/services/playback/source-check";
import type { KannaScene } from "@kunai/design/kanna";
import type { Key } from "ink";
import { useEffect, useMemo, useRef, useState } from "react";

import { showKanna } from "./kanna/roaming";
import { providerPickerSources } from "./overlay-provider-picker";
import {
  buildProviderPickerOptions,
  sortProvidersByConfigPriority,
  type SourceOption,
} from "./panel-data";
import { lanternRack, moveOnRack } from "./stage/stage-lanterns";
import { useStagePageSpace } from "./stage/stage-page";

/** Rows under the lanterns: the name, what is known about it, and today's check. */
export const LANTERN_WORDS = 3;

export type SourceRack = {
  readonly checks: ReadonlyMap<string, SourceCheck>;
  readonly published: PublishedCheck | null;
  /** Moves on the rack and tries sources. False leaves the key to the page. */
  readonly handleKey: (input: string, key: Key) => boolean;
};

const NO_CHECKS: ReadonlyMap<string, SourceCheck> = new Map();

function direction(key: Key): "up" | "down" | "left" | "right" | null {
  if (key.upArrow) return "up";
  if (key.downArrow) return "down";
  if (key.leftArrow) return "left";
  if (key.rightArrow) return "right";
  return null;
}

/** Trying sources, for Kanna: she looks about, then fetches what was found or droops. */
export function sceneForChecks(checks: ReadonlyMap<string, SourceCheck>): KannaScene | null {
  const states = [...checks.values()].map(({ state }) => state);
  if (states.length === 0) return null;
  if (states.includes("checking")) return "searching";
  return states.includes("works") ? "found" : "failed";
}

/** The live side of the Sources page: today's published check, and trying sources now. */
export function useSourceRack({
  open,
  online,
  container,
  options,
  index,
  filtering,
  onMove,
}: {
  readonly open: boolean;
  readonly online: boolean;
  readonly container: Pick<Container, "engine" | "providerHealth" | "providerRegistry">;
  readonly options: readonly SourceOption[];
  readonly index: number;
  readonly filtering: boolean;
  readonly onMove: (index: number) => void;
}): SourceRack {
  const space = useStagePageSpace();
  const [checks, setChecks] = useState(NO_CHECKS);
  const [published, setPublished] = useState<PublishedCheck | null>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    let here = true;
    if (online) {
      void loadPublishedCheck().then((check) => {
        if (here) setPublished(check);
        return undefined;
      });
    }
    return () => {
      here = false;
      running.current?.abort();
      running.current = null;
      setChecks(NO_CHECKS);
    };
  }, [open, online]);

  const scene = sceneForChecks(checks);
  useEffect(() => {
    showKanna(scene);
    return () => showKanna(null);
  }, [scene]);

  const check = (ids: readonly string[]) => {
    const busy = [...checks.values()].some(({ state }) => state === "checking");
    if (busy || !online) return;
    const session = new AbortController();
    running.current = session;
    const sources = ids.flatMap((id) => {
      const metadata = container.providerRegistry.get(id)?.metadata;
      return metadata ? [{ id, lane: resolveProviderLaneFromMetadata(metadata) }] : [];
    });
    void checkSources(
      {
        engine: container.engine,
        record: (delta) => recordSourceOutcome(container.providerHealth, delta),
      },
      sources,
      session.signal,
      (id, next) => {
        if (!session.signal.aborted) setChecks((all) => new Map(all).set(id, next));
      },
    );
  };

  const handleKey = (input: string, key: Key): boolean => {
    if (!open) return false;
    if (key.tab) {
      check(options.map(({ value }) => value));
      return true;
    }
    const focused = options[index];
    // A space before any letter finds nothing, so it is free to use.
    if (input === " " && !filtering && focused) {
      check([focused.value]);
      return true;
    }
    const way = direction(key);
    const rack = lanternRack(space, options.length, LANTERN_WORDS);
    if (!way || !rack) return false;
    // While a name is being typed, left and right belong to the cursor.
    if (filtering && (way === "left" || way === "right")) return false;
    onMove(moveOnRack(index, way, options.length, rack.columns));
    return true;
  };

  return { checks, published, handleKey };
}

/** Every source that can play what is open, in the user's order. */
export function useSourceOptions({
  overlay,
  container,
  state,
  cols,
}: {
  readonly overlay: OverlayState;
  readonly container: Container;
  readonly state: SessionState;
  readonly cols: number;
}): readonly SourceOption[] {
  const rawConfig = container.config.getRaw();
  return useMemo(() => {
    if (overlay.type !== "provider_picker") return [];
    // Dual-lane: a linked title (e.g. anime with a TMDB id) can also use the
    // other lane's providers; the resolve adapter maps kind/episode.
    const pickerLanes = providerPickerLanesForTitle(
      overlay.lane,
      state.currentTitle ? resolveTitleLaneEligibility(state.currentTitle) : null,
    );
    return buildProviderPickerOptions({
      providers: sortProvidersByConfigPriority({
        providers: container.providerRegistry
          .getAll()
          .map((p) => p.metadata)
          .filter((metadata) =>
            pickerLanes.some((lane) => providerMetadataMatchesLane(metadata, lane)),
          ),
        priority: providerPriorityForLane(rawConfig, overlay.lane),
      }),
      currentProvider: overlay.currentProvider,
      previewImageUrl: state.currentTitle?.posterUrl,
      ...providerPickerSources(container, state.currentTitle?.id, cols),
      isCrossLane: (metadata) => !providerMetadataMatchesLane(metadata, overlay.lane),
    });
  }, [overlay, container, rawConfig, state.currentTitle, cols]);
}
