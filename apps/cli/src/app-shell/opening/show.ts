/* oxlint-disable typescript/no-non-null-assertion -- every index is computed from the size of the buffer it reads */
// The show: what is on the picture right now, and how it becomes the next thing
//
// It runs on a clock, not on a frame count. A slow terminal gets fewer frames of
// the same five seconds, and the sound stays with the picture.

import { OPENING } from "@kunai/design/opening";

import {
  closedEyes,
  createFilm,
  drawChange,
  printPainting,
  type Grade,
  type Raster,
  type WordsSide,
} from "./light";
import { PICTURES, type PictureName } from "./pictures";
import type { OpeningScreen, Size } from "./screen";

const FRAME_MS = 33;
const CHANGE_MS = 620;
const LEAVE_MS = 380;
const BLINK_MS = 130;

export type ShowHost = {
  readonly screen: OpeningScreen;
  readonly words: WordsSide;
  readonly load: (name: PictureName) => Promise<Raster | null>;
  readonly now: () => number;
  readonly after: (ms: number, run: () => void) => () => void;
  readonly random: () => number;
  /** Nothing moves: every change is one cut. */
  readonly still: boolean;
};

export type Show = {
  /** The film can start at once after this. */
  readonly ready: () => Promise<void>;
  /** Plays the film once. `onWords` is when the words may come up. */
  readonly film: (grade: Grade, onWords: () => void) => Promise<void>;
  /** Cut straight to the lit picture. */
  readonly skip: () => void;
  readonly turnTo: (name: PictureName, grade: Grade) => Promise<void>;
  /** The lights go out. Resolves when it is dark. */
  readonly leave: (grade: Grade) => Promise<void>;
  readonly stop: () => void;
};

const flat = ({ width, height }: Size, [r, g, b]: Grade["ground"]): Raster => {
  const rgb = new Uint8Array(width * height * 3);
  for (let at = 0; at < rgb.length; at += 3) {
    rgb[at] = r;
    rgb[at + 1] = g;
    rgb[at + 2] = b;
  }
  return { width, height, rgb };
};

export function createShow(host: ShowHost): Show {
  const { screen, words } = host;
  const { moving, still } = screen;
  const pictures = new Map<PictureName, Raster>();
  /** Moves on whenever something new starts, which ends whatever was running. */
  let scene = 0;
  let cancel: (() => void) | null = null;
  let frame: Raster = { ...moving, rgb: new Uint8Array(moving.width * moving.height * 3) };
  let skipping = host.still;

  const picture = async (name: PictureName): Promise<Raster | null> => {
    const known = pictures.get(name) ?? (await host.load(name).catch(() => null));
    if (known) pictures.set(name, known);
    return known;
  };
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      const done = () => {
        cancel = null;
        resolve();
      };
      const drop = host.after(ms, done);
      cancel = () => {
        drop();
        done();
      };
    });
  const begin = (): number => {
    scene += 1;
    cancel?.();
    return scene;
  };

  /** Draws until `seconds` have passed, or until something else begins. */
  async function run(mine: number, full: number, draw: (at: number) => void): Promise<boolean> {
    const ms = host.still ? 0 : full;
    const start = host.now();
    for (;;) {
      if (mine !== scene) return false;
      const drawnAt = host.now();
      const at = drawnAt - start;
      draw(at >= ms ? full : at);
      await screen.show(frame);
      if (mine !== scene) return false;
      if (at >= ms) return true;
      await wait(Math.max(1, FRAME_MS - (host.now() - drawnAt)));
    }
  }

  /** Every few seconds, for as long as nobody presses anything. */
  async function blinkNowAndThen(mine: number, painting: Raster, open: Raster): Promise<void> {
    const shut = closedEyes(painting, open);
    for (;;) {
      await wait(2600 + host.random() * 3600);
      if (mine !== scene) return;
      const twice = host.random() < 0.25;
      for (let blink = twice ? 2 : 1; blink > 0; blink -= 1) {
        await screen.show(shut);
        await wait(BLINK_MS);
        if (mine !== scene) return;
        await screen.show(open);
        if (blink > 1) await wait(BLINK_MS);
        if (mine !== scene) return;
      }
    }
  }

  /** Swap the moving picture for the sharp one, and let her live in it. */
  async function settle(
    mine: number,
    name: PictureName,
    painting: Raster,
    grade: Grade,
  ): Promise<void> {
    const { light } = PICTURES[name];
    const sharp = printPainting(painting, still.width, still.height, grade, words, light);
    if (mine !== scene) return;
    await screen.show(sharp, true);
    if (name === "kanna" && !host.still && mine === scene)
      void blinkNowAndThen(mine, painting, sharp);
  }

  async function turnTo(name: PictureName, grade: Grade): Promise<void> {
    const mine = begin();
    const painting = await picture(name);
    if (!painting || mine !== scene) return;
    const { light } = PICTURES[name];
    const { width, height } = moving;
    const next = printPainting(painting, width, height, grade, words, light);
    const from = frame.rgb;
    frame = { width, height, rgb: new Uint8Array(from.length) };
    const { rgb } = frame;
    const source = {
      x: words === "left" ? light.x : 0.5,
      y: words === "left" ? light.y : 0.32,
    };
    const done = await run(mine, CHANGE_MS, (at) =>
      drawChange(from, next, source, at / CHANGE_MS, rgb),
    );
    if (done) await settle(mine, name, painting, grade);
  }

  return {
    ready: async () => void (await picture("kanna")),
    async film(grade, onWords) {
      const mine = begin();
      const painting = await picture("kanna");
      if (mine !== scene) return;
      if (!painting) {
        onWords();
        return;
      }
      const film = createFilm(painting, moving.width, moving.height, grade, words);
      const { rgb } = frame;
      const start = host.now();
      let told = false;
      const tell = () => {
        if (told) return;
        told = true;
        screen.makeRoom(words);
        onWords();
      };
      for (;;) {
        const drawnAt = host.now();
        const at = skipping ? OPENING.end : (drawnAt - start) / 1000;
        film.draw(at, rgb);
        await screen.show(frame);
        if (mine !== scene) return;
        if (at >= OPENING.words) tell();
        if (at >= OPENING.end) break;
        await wait(Math.max(1, FRAME_MS - (host.now() - drawnAt)));
        if (mine !== scene) return;
      }
      await settle(mine, "kanna", painting, grade);
    },
    /** Also counts before the film begins, while its picture is loading. */
    skip() {
      skipping = true;
    },
    turnTo,
    async leave(grade) {
      const mine = begin();
      const from = frame.rgb;
      const { width, height } = moving;
      const [r, g, b] = grade.ground;
      frame = flat(moving, grade.ground);
      const { rgb } = frame;
      await run(mine, LEAVE_MS, (at) => {
        const left = (1 - at / LEAVE_MS) ** 2;
        for (let pixel = 0; pixel < width * height * 3; pixel += 3) {
          rgb[pixel] = r + (from[pixel]! - r) * left;
          rgb[pixel + 1] = g + (from[pixel + 1]! - g) * left;
          rgb[pixel + 2] = b + (from[pixel + 2]! - b) * left;
        }
      });
    },
    stop() {
      begin();
      screen.close();
    },
  };
}
