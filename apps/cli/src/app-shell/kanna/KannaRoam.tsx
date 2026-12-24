import type { SessionState } from "@/domain/session/SessionState";
import {
  getTerminalCellPixels,
  subscribeTerminalCellPixels,
  type CellPixels,
} from "@/image/cell-size";
import { sendCommands } from "@/image/kitty-animation";
import { canUseFileTransmission } from "@/image/kitty-transport";
import { readKannaMemory, writeKannaMemory } from "@/infra/storage/kanna-memory";
import { Box, useInput, type DOMElement } from "ink";
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { companionMode } from "../companion-policy";
import { reducedMotionEnabled } from "../motion-policy";
import { MouseDispatchContext, type MouseDispatcher } from "../mouse/MouseRegions";
import { allocKittyImageId } from "../poster-renderer";
import { playSound } from "../sound/sounds";
import { supportsStageBackdrop } from "../stage/stage-backdrop";
import { useStageState } from "../stage/stage-store";
import { onPicturesLost } from "../terminal-pictures";
import { useShellDimensions } from "../use-viewport-policy";
import { letKannaRoam, type KannaRoamer } from "./roamer";
import { kannaIsOut, sceneFor, shownToKanna, subscribeShownToKanna } from "./roaming";
import { readScreen } from "./screen";
import { loadKannaStrip } from "./strips";

/** Below this there is no room to walk, and she would only be in the way. */
const MIN_COLUMNS = 50;
const MIN_ROWS = 18;
/** Tall screens can spare her a fourth row. */
const ROOMY_ROWS = 30;

function after(ms: number, run: () => void): () => void {
  const timer = setTimeout(run, ms);
  // Kunai can quit while she is thinking about her next step.
  timer.unref();
  return () => clearTimeout(timer);
}

function rootOf(node: DOMElement | null): DOMElement | null {
  let root = node;
  while (root?.parentNode) root = root.parentNode;
  return root;
}

/**
 * Only a Kitty or Ghostty window on this computer. It takes the strips from
 * disk, places them between the ground and the letters, and is not behind tmux,
 * which would move the text and leave her behind.
 */
function kannaMayRoam(): boolean {
  return companionMode() === "graphics" && supportsStageBackdrop() && canUseFileTransmission();
}

type Outing = { readonly roamer: KannaRoamer; readonly stop: () => void };

function start(options: {
  readonly root: () => DOMElement | null;
  readonly cell: CellPixels;
  readonly tall: boolean;
  readonly still: boolean;
  readonly dispatcher: MouseDispatcher | null;
  readonly memory: Awaited<ReturnType<typeof readKannaMemory>>;
}): Outing {
  const { cell, dispatcher } = options;
  const write = (text: string) => void process.stdout.write(text);
  const roamer = letKannaRoam({
    cell,
    size: cell.height * (options.tall ? 4 : 3),
    still: options.still,
    allocateId: () => allocKittyImageId(true),
    load: loadKannaStrip,
    send: (commands) => sendCommands(commands, { write }),
    write,
    look() {
      const root = options.root();
      const { columns, rows } = process.stdout;
      return root ? readScreen(root, columns, rows) : null;
    },
    now: Date.now,
    hour: () => new Date().getHours(),
    random: Math.random,
    after,
    memory: options.memory,
    remember: (memory) => writeKannaMemory(memory),
    petted: () => playSound("purr"),
  });
  const undo = [kannaIsOut(roamer), onPicturesLost(roamer.wiped)];
  if (dispatcher) {
    dispatcher.companion = roamer.mouse;
    undo.push(() => {
      dispatcher.companion = null;
    });
  }
  // A crash skips React. `exit` always runs, and a write to a terminal is done
  // before it returns, so no picture of her is left behind.
  process.once("exit", roamer.stop);
  undo.push(() => void process.removeListener("exit", roamer.stop));
  roamer.drawn();
  return {
    roamer,
    stop() {
      for (const done of undo) done();
      roamer.stop();
    },
  };
}

/** Mounted once, at the root. It takes no room and never renders again on its own. */
export function KannaRoam({ state }: { readonly state: SessionState }) {
  const cell = useSyncExternalStore(subscribeTerminalCellPixels, getTerminalCellPixels);
  const dispatcher = useContext(MouseDispatchContext);
  const { cols, rows } = useShellDimensions();
  const anchor = useRef<DOMElement | null>(null);
  const [roamer, setRoamer] = useState<KannaRoamer | null>(null);

  const { bare } = useStageState();
  const out = !bare && cell !== null && cols >= MIN_COLUMNS && rows >= MIN_ROWS && kannaMayRoam();
  const tall = rows >= ROOMY_ROWS;
  const still = reducedMotionEnabled();
  const scene = useSyncExternalStore(subscribeShownToKanna, shownToKanna) ?? sceneFor(state);
  const finishedSeries = state.watchTimeSummary !== null;

  useEffect(() => {
    if (!out || !cell) return undefined;
    let left = false;
    let stop: (() => void) | undefined;
    const come = async () => {
      const memory = await readKannaMemory();
      if (left) return;
      const root = () => rootOf(anchor.current);
      const kanna = start({ root, cell, tall, still, dispatcher, memory });
      stop = kanna.stop;
      setRoamer(kanna.roamer);
    };
    void come();
    return () => {
      left = true;
      stop?.();
      setRoamer(null);
    };
  }, [out, cell, tall, still, dispatcher]);

  useEffect(() => roamer?.scene(scene), [roamer, scene]);
  useEffect(() => {
    if (finishedSeries) roamer?.cheer();
  }, [roamer, finishedSeries]);
  useInput(() => roamer?.typed(), { isActive: roamer !== null });

  return <Box ref={anchor} position="absolute" width={0} height={0} />;
}
