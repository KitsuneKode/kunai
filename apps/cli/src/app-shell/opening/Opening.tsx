// The first minute: a film, a name, and two choices that change what you see
//
// Nothing here has to be answered. Esc leaves at any point with Kunai as it
// ships, and every answer is an ordinary setting that can be changed later.
// `/welcome` plays it again.

import { detectImageCapability } from "@/image";
import { getTerminalCellPixels, whenCellAnswered } from "@/image/cell-size";
import { canUseFileTransmission } from "@/image/kitty-transport";
import { getDesignThemeName, listThemes, setDesignTheme, type ThemeDef } from "@kunai/design";
import { Box, Text, useInput } from "ink";
import React, { useEffect, useMemo, useRef, useState } from "react";

import { reducedMotionEnabled } from "../motion-policy";
import { PickRow } from "../mouse/PickRow";
import { plainModeEnabled } from "../plain-mode";
import { allocKittyImageId } from "../poster-renderer";
import { truncateLine } from "../shell-text";
import { palette } from "../shell-theme";
import { playOpeningScore, playSound, quietSounds, soundReady } from "../sound/sounds";
import { supportsStageBackdrop, takeOverStagePicture } from "../stage/stage-backdrop";
import { StageButton, StageKeyRow, stageMargin, PRESS, type StageKey } from "../stage/stage-parts";
import { parseHexColor, type Rgb } from "../stage/stage-scrim";
import { repaintStage, useStageBare, useStageMounted } from "../stage/stage-store";
import { StageTitle, supportsLargeTitles } from "../stage/stage-title";
import { useShellDimensions } from "../use-viewport-policy";
import { WORDS_SHARE, type Grade, type WordsSide } from "./light";
import { loadPicture, type PictureName } from "./pictures";
import { blockScreen, pixelScreen, type OpeningScreen } from "./screen";
import { createShow, type Show } from "./show";

export type OpeningAnswers = {
  readonly mode: "series" | "anime" | "youtube";
  readonly theme: string;
};

const LANES = [
  { value: "series", label: "Series & films", picture: "bus" },
  { value: "anime", label: "Anime", picture: "moth" },
  { value: "youtube", label: "YouTube", picture: "bridge" },
] as const satisfies readonly {
  value: OpeningAnswers["mode"];
  label: string;
  picture: PictureName;
}[];

/** Below this the picture would leave no room for the words. */
const MIN_COLUMNS = 56;
const MIN_ROWS = 20;
/** Kunai's own colours tint the picture this much; the film keeps the painter's. */
const TINT = 0.6;
const BLACK: Rgb = [12, 12, 11];

type Step = "film" | "name" | "lane" | "colours" | "leaving";

export function gradeFor(theme: ThemeDef, strength: number): Grade {
  const color = (hex: string) => parseHexColor(hex) ?? BLACK;
  const ground = color(theme.palette.bg);
  return {
    ground,
    accent: color(theme.palette.accent),
    text: color(theme.palette.text),
    shadow: theme.appearance === "light" ? BLACK : ground,
    strength,
  };
}

function gradeAt(theme: number, strength = TINT): Grade {
  const themes = listThemes();
  const def = themes[theme] ?? themes[0];
  if (!def) throw new Error("Kunai has no themes");
  return gradeFor(def, strength);
}

/** The film is a night scene, whatever colours the app has. */
const nightOf = (grade: Grade): Grade => ({
  ...grade,
  ground: grade.shadow,
  text: [240, 235, 225],
  strength: 0,
});

export function wordsSide(columns: number, rows: number): WordsSide {
  return columns >= 96 && columns >= rows * 2.3 ? "left" : "below";
}

/** Not where a picture cannot be drawn, or would arrive too slowly to be one. */
function canDrawAt(columns: number, rows: number): boolean {
  if (plainModeEnabled() || columns < MIN_COLUMNS || rows < MIN_ROWS) return false;
  if (process.env.SSH_CONNECTION || process.env.SSH_TTY) return false;
  return detectImageCapability().available && parseHexColor(palette.bg) !== null;
}

const takesPixels = () => supportsStageBackdrop() && canUseFileTransmission();

/**
 * True once the kind of screen is settled. A built Kunai is on screen before the
 * terminal has answered, and starting then would mean blocks in a window that
 * can show the painting.
 */
function useMeasured(): boolean {
  const [measured, setMeasured] = useState(
    () => !takesPixels() || getTerminalCellPixels() !== null,
  );
  useEffect(() => {
    if (measured) return undefined;
    return whenCellAnswered(() => setMeasured(true));
  }, [measured]);
  return measured;
}

function chooseScreen(columns: number, rows: number): OpeningScreen | null {
  if (!canDrawAt(columns, rows)) return null;
  const host = {
    columns,
    rows,
    write: (text: string) => void process.stdout.write(text),
  };
  const cell = getTerminalCellPixels();
  if (cell && takesPixels())
    return pixelScreen({ ...host, cell, allocateId: () => allocKittyImageId(true) });
  return blockScreen({ ...host, ground: () => parseHexColor(palette.bg) ?? BLACK });
}

/** Five letters, two pixels to a cell, for terminals that cannot draw large text. */
const LETTERS = [
  ["█ ▄▀", "█ █", "█▄ █", "▄▀▀▄", "█"],
  ["█▀▄ ", "█ █", "█ ▀█", "█▀▀█", "█"],
  ["▀  ▀", " ▀▀", "▀  ▀", "▀  ▀", "▀"],
] as const;

function Name({ width, size }: { readonly width: number; readonly size: 3 | 4 }) {
  if (supportsLargeTitles() || plainModeEnabled() || width < 24)
    return <StageTitle title="Kunai" width={width} size={size} />;
  return (
    <Box flexDirection="column" flexShrink={0}>
      {LETTERS.map((row) => (
        <Text key={row.join()} bold color={palette.text}>
          {row.map((part, index) => part.padEnd([5, 4, 5, 5, 1][index] ?? 1)).join("")}
        </Text>
      ))}
    </Box>
  );
}

function Choices<T extends { readonly label: string }>({
  id,
  items,
  selected,
  width,
  most,
  loose = false,
  swatch,
}: {
  readonly id: string;
  readonly items: readonly T[];
  readonly selected: number;
  readonly width: number;
  readonly most: number;
  readonly loose?: boolean;
  readonly swatch?: (item: T) => React.ReactNode;
}) {
  const visible = Math.min(items.length, Math.max(3, most));
  const first = Math.max(0, Math.min(selected - Math.floor(visible / 2), items.length - visible));
  const plain = plainModeEnabled();
  return (
    <Box flexDirection="column" flexShrink={0}>
      {items.slice(first, first + visible).map((item, offset) => {
        const index = first + offset;
        const on = index === selected;
        return (
          <PickRow key={item.label} id={`${id}:${index}`} index={index} selectedIndex={selected}>
            <Box width={width} flexShrink={0} marginBottom={loose ? 1 : 0}>
              <Text color={palette.accent}>{on ? (plain ? "> " : "▌ ") : "  "}</Text>
              {swatch?.(item)}
              <Text bold={on} color={on ? palette.text : palette.muted}>
                {truncateLine(item.label, width - 10)}
              </Text>
            </Box>
          </PickRow>
        );
      })}
    </Box>
  );
}

const swatch = ({ palette: colors }: ThemeDef) => (
  <Text>
    <Text color={colors.bg}>▄</Text>
    <Text color={colors.accent}>▄</Text>
    <Text color={colors.text}>▄</Text>
    {"  "}
  </Text>
);

export function Opening({
  mode,
  soundOn,
  canHear,
  onSound,
  onDone,
}: {
  readonly mode: OpeningAnswers["mode"];
  readonly soundOn: boolean;
  /** Without a way to play sound there is nothing to turn off. */
  readonly canHear: boolean;
  readonly onSound: (on: boolean) => void;
  /** Null when someone left before the end; nothing is changed then. */
  readonly onDone: (answers: OpeningAnswers | null) => void;
}) {
  const { cols: columns, rows } = useShellDimensions();
  const themes = useMemo(() => listThemes(), []);
  const [before] = useState(getDesignThemeName);
  const [step, setStep] = useState<Step>("film");
  const [lane, setLane] = useState(() =>
    Math.max(
      0,
      LANES.findIndex((l) => l.value === mode),
    ),
  );
  const [theme, setTheme] = useState(() =>
    Math.max(
      0,
      themes.findIndex((t) => t.name === before),
    ),
  );
  const [sound, setSound] = useState(soundOn);
  const show = useRef<Show | null>(null);
  const skipped = useRef(false);
  const screen = useRef<OpeningScreen | null>(null);
  const side = wordsSide(columns, rows);
  const measured = useMeasured();

  useStageMounted(true);
  useStageBare();

  const latest = useRef({ step, lane, theme });
  useEffect(() => {
    latest.current = { step, lane, theme };
  });

  // One show per window size. The first plays the film; a resize goes straight
  // back to where the person was.
  useEffect(() => {
    if (!measured) return undefined;
    let gone = false;
    const drawn = chooseScreen(columns, rows);
    if (!drawn) {
      setStep((now) => (now === "film" ? "name" : now));
      return undefined;
    }
    screen.current = drawn;
    const still = reducedMotionEnabled();
    const next = createShow({
      screen: drawn,
      words: side,
      load: loadPicture,
      still,
      now: () => performance.now(),
      after: (ms, run) => {
        const timer = setTimeout(run, ms);
        timer.unref();
        return () => clearTimeout(timer);
      },
      random: Math.random,
    });
    show.current = next;
    const giveBack = takeOverStagePicture();
    const name = () => {
      if (!gone) setStep((now) => (now === "film" ? "name" : now));
    };
    const begin = async () => {
      const at = latest.current;
      const day = gradeAt(at.theme, 0);
      if (at.step !== "film") {
        drawn.makeRoom(side);
        const picture = at.step === "lane" ? (LANES[at.lane]?.picture ?? "bus") : "kanna";
        await next.turnTo(picture, gradeAt(at.theme, at.step === "name" ? 0 : TINT));
        return;
      }
      await next.ready();
      if (!still) {
        await soundReady();
        if (gone) return;
        if (!skipped.current) await playOpeningScore();
      }
      if (gone) return;
      const night = nightOf(day);
      if (night.ground === day.ground) await next.film(day, name);
      else {
        // On a light theme the night ends in the colours of the page.
        await next.film(night, () => void next.turnTo("kanna", day).then(name));
      }
    };
    void begin();
    return () => {
      gone = true;
      next.stop();
      giveBack();
      show.current = null;
      screen.current = null;
    };
    // Colours and choices reach the show through `turnTo`, not by starting it again.
  }, [columns, rows, side, measured]);

  // Ink may have written over the picture beside the words.
  useEffect(() => {
    if (step === "film") return undefined;
    const timer = setTimeout(() => screen.current?.again(), 0);
    return () => clearTimeout(timer);
  });

  const pickLane = (index: number) => {
    const next = Math.min(LANES.length - 1, Math.max(0, index));
    const picked = LANES[next];
    if (!picked || next === lane) return;
    setLane(next);
    playSound("move", next * 2);
    void show.current?.turnTo(picked.picture, gradeAt(theme));
  };
  const pickTheme = (index: number) => {
    const next = (index + themes.length) % themes.length;
    const picked = themes[next];
    if (!picked || next === theme) return;
    setTheme(next);
    setDesignTheme(picked.name);
    repaintStage();
    playSound("move", next % 10);
    void show.current?.turnTo("kanna", gradeAt(next));
  };
  const goTo = (next: "name" | "lane" | "colours") => {
    setStep(next);
    const picture = next === "lane" ? (LANES[lane]?.picture ?? "bus") : "kanna";
    void show.current?.turnTo(picture, gradeAt(theme, next === "name" ? 0 : TINT));
  };
  const finish = (answers: OpeningAnswers | null) => {
    if (step === "leaving") return;
    setStep("leaving");
    if (!answers && themes[theme]?.name !== before) {
      setDesignTheme(before);
      repaintStage();
    }
    playSound(answers ? "ready" : "back");
    const dark = show.current?.leave(gradeAt(theme)) ?? Promise.resolve();
    void dark.then(() => onDone(answers));
  };

  useInput((input, key) => {
    if (key.ctrl || key.meta) return;
    if (input === "m" && canHear) {
      if (sound) quietSounds();
      setSound(!sound);
      onSound(!sound);
      return;
    }
    if (step === "leaving") return;
    if (step === "film") {
      // The rest of the music belongs to a film nobody is watching any more.
      skipped.current = true;
      quietSounds();
      playSound("choose", 0);
      show.current?.skip();
      return;
    }
    if (key.escape) return finish(null);
    const down = key.downArrow || input === "j";
    const up = key.upArrow || input === "k";
    const back = key.leftArrow || key.backspace;
    if (step === "name") {
      if (key.return || input === " ") {
        playSound("choose", 0);
        goTo("lane");
      }
    } else if (step === "lane") {
      if (down) pickLane(lane + 1);
      else if (up) pickLane(lane - 1);
      else if (back) goTo("name");
      else if (key.return) {
        playSound("choose", 2);
        goTo("colours");
      }
    } else if (down) pickTheme(theme + 1);
    else if (up) pickTheme(theme - 1);
    else if (back) goTo("lane");
    else if (key.return)
      finish({ mode: LANES[lane]?.value ?? mode, theme: themes[theme]?.name ?? before });
  });

  if (step === "film" || step === "leaving")
    return <Box width={columns} height={rows} flexShrink={0} />;

  const margin = stageMargin(columns);
  const left = side === "left";
  const width = Math.max(
    20,
    (left ? Math.floor(columns * WORDS_SHARE.left) : columns) - margin * 2,
  );
  // The last row stays free: a line that ends on it scrolls some terminals.
  const tall = rows - 1;
  const alone = !canDrawAt(columns, rows);
  const height = left || alone ? tall : Math.ceil(rows * WORDS_SHARE.below) - 1;
  const soundKey: StageKey[] = canHear
    ? [{ key: "m", label: sound ? "sound off" : "sound on", press: "m" }]
    : [];
  const skip: StageKey = { key: "Esc", label: "skip", press: PRESS.escape };
  const next: StageKey = { key: "Enter", label: "next", press: PRESS.enter };
  const keys =
    step === "name"
      ? [skip, ...soundKey]
      : [step === "colours" ? { ...next, label: "done" } : next, skip, ...soundKey];
  const above =
    left && !alone ? Math.max(1, Math.floor(rows * (step === "colours" ? 0.16 : 0.3))) : 0;

  return (
    <Box width={columns} height={tall} flexDirection="column" flexShrink={0} overflow="hidden">
      <Box height={left && !alone ? above : tall - height} flexShrink={0} />
      <Box flexDirection="column" flexGrow={1} paddingX={margin} width={width + margin * 2}>
        {step === "name" ? (
          <>
            <Name width={width} size={left || rows >= 34 ? 4 : 3} />
            <Box marginTop={1} marginBottom={left ? 2 : 1} flexShrink={0}>
              <Text color={palette.text}>Type a title, watch it.</Text>
            </Box>
            <StageButton label="Start" />
          </>
        ) : step === "lane" ? (
          <>
            <StageTitle title="What do you watch?" width={width} size={2} />
            <Box height={1} flexShrink={0} />
            <Choices
              id="opening:lane"
              items={LANES}
              selected={lane}
              width={width}
              most={3}
              loose={left}
            />
          </>
        ) : (
          <>
            <StageTitle title="Pick your colors" width={width} size={2} />
            <Box height={1} flexShrink={0} />
            <Choices
              id="opening:colours"
              items={themes}
              selected={theme}
              width={width}
              most={left ? rows - above - 6 : height - 5}
              swatch={swatch}
            />
          </>
        )}
        <Box flexGrow={1} />
        <Box flexShrink={0}>
          <StageKeyRow keys={keys} width={width} />
        </Box>
      </Box>
    </Box>
  );
}
